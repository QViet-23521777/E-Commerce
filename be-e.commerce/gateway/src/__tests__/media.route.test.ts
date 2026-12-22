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

// ---- live routes ----

test("public live routes proxy without a token and carry no identity", async () => {
  const s = setup();
  try {
    const PUBLIC: [string, string][] = [
      ["GET", "/api/media/live"],
      ["GET", "/api/media/live/s1"],
      ["POST", "/api/media/live/s1/viewer-token"],
      ["GET", "/api/media/live/s1/messages"],
    ];
    for (const [m, p] of PUBLIC) {
      const res = await req(p, { method: m, headers: { "x-user-id": "forged" } });
      assert.equal(res.status, 200, `${m} ${p}`);
    }
    assert.deepEqual(
      s.calls.map((c) => `${c.method} ${c.url}`),
      PUBLIC.map(([m, p]) => `${m} http://media-service${p}`),
    );
  } finally {
    s.restore();
  }
});

const SELLER: [string, string][] = [
  ["POST", "/api/media/live"],
  ["GET", "/api/media/live/mine"],
  ["POST", "/api/media/live/s1/start"],
  ["POST", "/api/media/live/s1/end"],
  ["POST", "/api/media/live/s1/pin"],
  ["POST", "/api/media/live/s1/voucher"],
  ["DELETE", "/api/media/live/s1/pin"],
];

test("seller live routes return 401 without a token", async () => {
  const s = setup();
  try {
    for (const [m, p] of SELLER) {
      assert.equal((await req(p, { method: m })).status, 401, `${m} ${p}`);
    }
    assert.equal(s.calls.length, 0);
  } finally {
    s.restore();
  }
});

test("seller live routes proxy with the token's identity; /live/mine is not captured by /:id", async () => {
  const s = setup();
  try {
    const h = {
      Authorization: `Bearer ${s.token}`,
      "content-type": "application/json",
      "x-user-id": "victim",
    };
    for (const [m, p] of SELLER) {
      const res = await req(p, { method: m, headers: h, body: m === "POST" ? "{}" : undefined });
      assert.equal(res.status, 200, `${m} ${p}`);
    }
    assert.deepEqual(
      s.calls.map((c) => `${c.method} ${c.url}`),
      SELLER.map(([m, p]) => `${m} http://media-service${p}`),
    );
    for (const c of s.calls) {
      assert.equal(c.headers["x-user-id"], "user_1");
      assert.equal(c.headers["x-user-role"], "user");
    }
  } finally {
    s.restore();
  }
});

test("live :id routes reject unsafe ids", async () => {
  const s = setup();
  try {
    const h = { Authorization: `Bearer ${s.token}` };
    for (const p of ["/api/media/live/%2e%2e", "/api/media/live/..%2Finternal%2Fx/messages"]) {
      assert.equal((await req(p, { headers: h })).status, 404, p);
    }
    assert.equal((await req("/api/media/live/a%2Fb/start", { method: "POST", headers: h })).status, 404);
    assert.equal(s.calls.length, 0);
  } finally {
    s.restore();
  }
});

test("livekit webhook forwards the raw body and Authorization untouched, without the internal secret", async () => {
  const s = setup();
  try {
    const raw = '{"event":"room_finished",  "room":{"name":"live-s1"}}\n';
    const res = await req("/api/media/livekit/webhook", {
      method: "POST",
      headers: { "content-type": "application/webhook+json", authorization: "signed.jwt.value" },
      body: raw,
    });
    assert.equal(res.status, 200);
    assert.equal(s.calls.length, 1);
    const c = s.calls[0];
    assert.equal(c.url, "http://media-service/api/media/livekit/webhook");
    assert.equal(c.method, "POST");
    assert.equal(c.body, raw);
    assert.equal(c.headers["authorization"], "signed.jwt.value");
    assert.equal(c.headers["content-type"], "application/webhook+json");
    assert.equal(c.headers["x-internal-secret"], undefined);
    assert.equal(c.headers["x-user-id"], undefined);
  } finally {
    s.restore();
  }
});

test("livekit webhook returns the upstream status and body (e.g. 401)", async () => {
  const s = setup();
  const prev = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response('{"success":false,"message":"Invalid signature"}', {
      status: 401,
      headers: { "content-type": "application/json" },
    })) as any;
  try {
    const res = await req("/api/media/livekit/webhook", {
      method: "POST",
      body: "{}",
      headers: { "accept-language": "en" },
    });
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), {
      success: false,
      message: "Invalid signature",
      code: "payment.invalidSignature",
    });
  } finally {
    globalThis.fetch = prev;
    s.restore();
  }
});

test("internal live paths are never exposed", async () => {
  const s = setup();
  try {
    const h = { Authorization: `Bearer ${s.token}` };
    for (const p of [
      "/api/media/internal/live/s1/status",
      "/api/media/internal/live/s1/messages",
      "/internal/live/s1/status",
      "/api/media/live/s1/status",
    ]) {
      for (const m of ["GET", "POST"]) {
        const res = await req(p, { method: m, headers: h });
        assert.equal(res.status, 404, `${m} ${p}`);
      }
    }
    assert.equal(s.calls.length, 0);
  } finally {
    s.restore();
  }
});
