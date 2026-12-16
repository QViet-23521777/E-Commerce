import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { createApp } from "../app";

const env = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };

const setup = () => {
  process.env.JWT_SECRET = "test_secret";
  process.env.INTERNAL_SECRET = "internal_secret";
  const token = jwt.sign({ userId: "u1", email: "u1@example.com", role: "user" }, process.env.JWT_SECRET);
  const calls: { url: string; body?: string }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any) => {
    calls.push({ url: String(input), body: init?.body });
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as any;
  const app = createApp();
  const post = (path: string, body: unknown, auth?: string) =>
    app.request(
      path,
      {
        method: "POST",
        headers: { "content-type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
        body: JSON.stringify(body),
      },
      env,
    );
  return { token, calls, post, restore: () => (globalThis.fetch = originalFetch) };
};

for (const [action, extra] of [
  ["create", { address: "A", phone: "P" }],
  ["verify", { otp: "123456" }],
] as const) {
  test(`applying to sell (${action}) is only for the signed-in account itself`, async () => {
    const s = setup();
    try {
      assert.equal((await s.post(`/api/sellers/${action}`, { userId: "u1", ...extra })).status, 401);
      assert.equal((await s.post(`/api/sellers/${action}`, { userId: "victim", ...extra }, s.token)).status, 403);
      assert.equal(s.calls.length, 0);
      const ok = await s.post(`/api/sellers/${action}`, { userId: "u1", ...extra }, s.token);
      assert.equal(ok.status, 200);
      assert.ok(s.calls[0].url.endsWith(`/api/sellers/${action}`));
      assert.deepEqual(JSON.parse(s.calls[0].body!), { userId: "u1", ...extra });
    } finally {
      s.restore();
    }
  });

  test(`applying to sell (${action}) is limited per address`, async () => {
    const s = setup();
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        statuses.push((await s.post(`/api/sellers/${action}`, { userId: "u1", ...extra }, s.token)).status);
      }
      assert.equal(statuses[0], 200);
      assert.equal(statuses[5], 429);
    } finally {
      s.restore();
    }
  });
}
