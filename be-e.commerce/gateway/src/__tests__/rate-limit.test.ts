import test from "node:test";
import assert from "node:assert/strict";

import { createApp } from "../app";

test("blocks repeated login attempts after the limit", async () => {
  process.env.JWT_SECRET = "test_secret";
  process.env.INTERNAL_SECRET = "internal_secret";
  process.env.USER_SERVICE_URL = "http://user-service";
  process.env.ALLOWED_ORIGINS = "http://localhost:3100";

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ success: false }), {
      status: 401,
      headers: { "content-type": "application/json" },
    })) as any;

  try {
    const app = createApp();
    const attempt = () =>
      app.request("/api/users/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "a@b.c", password: "wrong" }),
      });

    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      statuses.push((await attempt()).status);
    }

    assert.ok(
      statuses.includes(429),
      `expected a 429 within 7 attempts, got ${statuses.join(",")}`,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("behind a trusted proxy each visitor gets their own login budget", async () => {
  process.env.JWT_SECRET = "test_secret";
  process.env.INTERNAL_SECRET = "internal_secret";
  process.env.USER_SERVICE_URL = "http://user-service";
  process.env.ALLOWED_ORIGINS = "http://localhost:3100";
  process.env.TRUSTED_PROXY_IPS = "172.18.0.250";

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ success: false }), {
      status: 401,
      headers: { "content-type": "application/json" },
    })) as any;

  try {
    const app = createApp();
    const tunnel = { incoming: { socket: { remoteAddress: "172.18.0.250" } } };
    const attempt = (visitor: string) =>
      app.request(
        "/api/users/login",
        {
          method: "POST",
          headers: { "content-type": "application/json", "cf-connecting-ip": visitor },
          body: JSON.stringify({ email: "a@b.c", password: "wrong" }),
        },
        tunnel,
      );

    for (let i = 0; i < 6; i++) await attempt("203.0.113.1");
    assert.equal((await attempt("203.0.113.1")).status, 429, "first visitor should be limited");
    assert.notEqual((await attempt("203.0.113.2")).status, 429, "second visitor shares the first one's budget");
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.TRUSTED_PROXY_IPS;
  }
});

test("successful logins do not use up the login budget", async () => {
  process.env.JWT_SECRET = "test_secret";
  process.env.INTERNAL_SECRET = "internal_secret";
  process.env.USER_SERVICE_URL = "http://user-service";
  process.env.ALLOWED_ORIGINS = "http://localhost:3100";

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as any;

  try {
    const app = createApp();
    // Its own socket address, so earlier tests' failures are not in this budget.
    const own = { incoming: { socket: { remoteAddress: "10.9.9.9" } } };
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) {
      const res = await app.request(
        "/api/users/login",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "a@b.c", password: "right" }),
        },
        own,
      );
      statuses.push(res.status);
    }
    assert.deepEqual(statuses, Array(8).fill(200));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
