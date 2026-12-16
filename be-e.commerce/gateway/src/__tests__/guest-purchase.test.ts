import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

import { createApp } from "../app";

const env = { incoming: { socket: { remoteAddress: "127.0.0.1" } } };
const ID = "01a27f15-4863-7e3b-a89c-0c63b3edf2a9";

const setup = () => {
  process.env.JWT_SECRET = "test_secret";
  process.env.INTERNAL_SECRET = "internal_secret";
  const calls: Record<string, string>[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: any, init: any) => {
    calls.push(init?.headers ?? {});
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as any;
  return { calls, restore: () => (globalThis.fetch = originalFetch) };
};
const send = (method: string, path: string, headers: Record<string, string> = {}) =>
  createApp().request(
    path,
    { method, headers: { "content-type": "application/json", ...headers }, ...(method === "GET" ? {} : { body: "{}" }) },
    env,
  );

test("a visitor who is not signed in cannot reach any buying or stock route", async () => {
  const s = setup();
  try {
    for (const [method, path] of [
      ["GET", "/api/cart"], ["PUT", "/api/cart"], ["DELETE", "/api/cart"], ["POST", "/api/cart/merge"],
      ["POST", `/api/cart/orders/${ID}/snapshot`],
      ["POST", "/api/payments/wallet/checkout"], ["POST", "/api/payments/momo/create"], ["POST", "/api/payments/vnpay/create"],
      ["POST", `/api/payments/${ID}/cancel`], ["PATCH", `/api/payments/${ID}/fulfillment`],
      ["POST", "/api/promotions/validate"], ["POST", "/api/promotions/redeem"],
      ["POST", "/api/products"], ["POST", "/api/inventory"], ["PUT", `/api/inventory/${ID}/quantity`], ["DELETE", `/api/inventory/${ID}`],
      ["POST", `/api/media/live/${ID}/pin`], ["POST", `/api/media/live/${ID}/voucher`],
    ]) {
      // A forged identity header must not count as being signed in.
      const res = await send(method, path, { "x-user-id": "victim", "x-user-role": "admin" });
      assert.equal(res.status, 401, `${method} ${path}`);
    }
    assert.equal(s.calls.length, 0);
  } finally {
    s.restore();
  }
});

test("the momo callback forwards who is signed in, and never a forged identity", async () => {
  const s = setup();
  try {
    const token = jwt.sign({ userId: "u1", email: "u1@example.com", role: "user" }, process.env.JWT_SECRET!);
    const ipn = "/api/payments/momo/ipn";

    assert.equal((await send("POST", ipn, { Authorization: `Bearer ${token}` })).status, 200);
    assert.equal(s.calls[0]["x-user-id"], "u1");

    // MoMo itself has no account: it still gets through, with no identity.
    assert.equal((await send("POST", ipn, { "x-user-id": "victim" })).status, 200);
    assert.equal(s.calls[1]["x-user-id"], undefined);

    assert.equal((await send("POST", ipn, { Authorization: "Bearer bad" })).status, 401);
    assert.equal(s.calls.length, 2);
  } finally {
    s.restore();
  }
});
