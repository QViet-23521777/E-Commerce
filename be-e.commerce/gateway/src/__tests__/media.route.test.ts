import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { createApp } from "../app";

const ENV = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };

const setup = () => {
  process.env.JWT_SECRET = "test_secret";
  process.env.INTERNAL_SECRET = "internal_secret";
  process.env.MEDIA_SERVICE_URL = "http://media-service";
  const token = jwt.sign(
    { userId: "user_1", email: "user@example.com", role: "user" },
    process.env.JWT_SECRET,
  );
  const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any) => {
    const headers: Record<string, string> =
      init?.headers instanceof Headers
        ? Object.fromEntries(init.headers.entries())
        : (init?.headers ?? {});
    calls.push({ url: String(input), method: init?.method, headers, body: init?.body });
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as any;
  return { token, calls, restore: () => (globalThis.fetch = originalFetch) };
};

const req = (path: string, init: RequestInit = {}) =>
  createApp().request(path, init, ENV);

const ROUTES: [string, string][] = [
  ["POST", "/api/media/calls"],
  ["GET", "/api/media/calls/active"],
  ["POST", "/api/media/calls/c1/accept"],
  ["POST", "/api/media/calls/c1/reject"],
  ["POST", "/api/media/calls/c1/cancel"],
  ["POST", "/api/media/calls/c1/end"],
  ["POST", "/api/media/calls/c1/heartbeat"],
  ["GET", "/api/media/ice-servers"],
];

test("no bearer -> 401 on every media route, service untouched", async () => {
  const s = setup();
  try {
    for (const [m, p] of ROUTES) {
      assert.equal((await req(p, { method: m })).status, 401, `${m} ${p}`);
    }
    assert.equal(s.calls.length, 0);
  } finally {
    s.restore();
  }
});

test("each media route proxies to MEDIA_SERVICE_URL with the token's identity", async () => {
  const s = setup();
  try {
    const h = {
      Authorization: `Bearer ${s.token}`,
      "content-type": "application/json",
      "x-user-id": "victim",
    };
    for (const [m, p] of ROUTES) {
      const res = await req(p, { method: m, headers: h, body: m === "POST" ? "{}" : undefined });
      assert.equal(res.status, 200, `${m} ${p}`);
    }
    assert.deepEqual(
      s.calls.map((c) => `${c.method} ${c.url}`),
      ROUTES.map(([m, p]) => `${m} http://media-service${p}`),
    );
    for (const c of s.calls) {
      assert.equal(c.headers["x-user-id"], "user_1");
      assert.equal(c.headers["x-internal-secret"], "internal_secret");
    }
  } finally {
    s.restore();
  }
});

test("POST /calls forwards the body", async () => {
  const s = setup();
  try {
    const payload = JSON.stringify({ conversationId: "c1", socketId: "sock" });
    const res = await req("/api/media/calls", {
      method: "POST",
      headers: { Authorization: `Bearer ${s.token}`, "content-type": "application/json" },
      body: payload,
    });
    assert.equal(res.status, 200);
    assert.equal(s.calls[0].body, payload);
  } finally {
    s.restore();
  }
});

test("internal and unlisted media paths never reach the service", async () => {
  const s = setup();
  try {
    const h = { Authorization: `Bearer ${s.token}` };
    assert.equal((await req("/api/media/internal/x", { headers: h })).status, 404);
    for (const p of [
      "/api/media/internal/calls/x",
      "/api/media/calls/..%2Finternal%2Fx/end",
      "/api/media/calls/%2e%2e/end",
      "/api/media/calls/c1/other",
    ]) {
      for (const m of ["GET", "POST"]) await req(p, { method: m, headers: h });
    }
    for (const c of s.calls) {
      assert.ok(!c.url.includes("/internal/") && !/\.\./.test(c.url), `leaked: ${c.url}`);
    }
  } finally {
    s.restore();
  }
});
