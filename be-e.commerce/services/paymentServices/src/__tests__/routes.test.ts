import { PAYMENT_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import paymentRoutes from "../routes/payment.routes";
import walletRouter from "../routes/wallet.routes";
import { creditWallet } from "../services/wallet.service";
import { mockInventory } from "./helpers/fetchMock";

before(setupTestDb);
beforeEach(() => resetTables(...PAYMENT_TABLES));
after(teardownTestDb);

let inv: ReturnType<typeof mockInventory> | undefined;
afterEach(() => {
  inv?.restore();
  inv = undefined;
});

const app = new Hono();
app.route("/api/payments", paymentRoutes);
app.route("/api/wallets", walletRouter);

const H = (user?: string): Record<string, string> => ({
  "x-internal-secret": process.env.INTERNAL_SECRET!,
  "content-type": "application/json",
  ...(user ? { "x-user-id": user } : {}),
});
const json = async (res: Response): Promise<any> => res.json();
const checkout = (body: unknown) =>
  app.request("/api/payments/wallet/checkout", { method: "POST", headers: H("u1"), body: JSON.stringify(body) });

test("missing internal secret is 403", async () => {
  const res = await app.request("/api/wallets/me", { headers: { "x-user-id": "u1" } });
  assert.equal(res.status, 403);
});

test("GET /api/wallets/me keeps the wallet keys", async () => {
  const res = await app.request("/api/wallets/me", { headers: H("u1") });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys((await json(res)).data), [
    "id", "userId", "balance", "points", "lifetimePoints", "createdAt", "updatedAt",
  ]);
});

test("wallet checkout without money is 402", async () => {
  inv = mockInventory({ inventories: { inv1: { price: 50000, name: "Cup", sellerId: "s1", quantity: 5 } } });
  await creditWallet("u1", 10);
  const res = await checkout({ items: [{ productId: "inv1", quantity: 1 }] });
  assert.equal(res.status, 402);
  assert.equal((await json(res)).message, "Insufficient balance");
});

test("unknown order is 404", async () => {
  const res = await app.request("/api/payments/not-an-order", { headers: H("u1") });
  assert.equal(res.status, 404);
  assert.equal((await json(res)).message, "Payment not found");
});

test("vnpay ipn with a bad signature answers 97", async () => {
  const res = await app.request("/api/payments/vnpay/ipn?vnp_TxnRef=x&vnp_SecureHash=bad", { headers: H() });
  assert.equal(res.status, 200);
  assert.equal((await json(res)).RspCode, "97");
});

test("rejects NUL and non-string checkout strings", async () => {
  await creditWallet("u1", 1000);
  const nul = await checkout({ amount: 100, shippingAddress: { fullName: "a\u0000" } });
  assert.equal(nul.status, 400);
  const num = await checkout({ amount: 100, orderInfo: 5 });
  assert.equal(num.status, 400);

  const res = await app.request("/api/payments/%00", { headers: H("u1") });
  assert.equal(res.status, 404);
  assert.equal((await json(res)).message, "Payment not found");
});

test("admin credit with a NUL userId is 400", async () => {
  const res = await app.request("/api/wallets/admin/credit", {
    method: "POST",
    headers: H(),
    body: JSON.stringify({ userId: "u\u0000", amount: 1000 }),
  });
  assert.equal(res.status, 400);
  assert.equal((await json(res)).message, "Invalid userId");
});

test("a mock momo order is only confirmed by the signed-in buyer who owns it", async () => {
  inv = mockInventory({ inventories: { inv1: { price: 50000, name: "Cup", sellerId: "s1", quantity: 5 } } });
  const created = await app.request("/api/payments/momo/create", {
    method: "POST",
    headers: H("u1"),
    body: JSON.stringify({ items: [{ productId: "inv1", quantity: 1 }] }),
  });
  const order = (await json(created)).data;
  const ipn = (user?: string) =>
    app.request("/api/payments/momo/ipn", {
      method: "POST",
      headers: H(user),
      body: JSON.stringify({
        orderId: order.orderId, requestId: order.requestId, amount: order.amount,
        partnerCode: order.partnerCode, resultCode: 0, message: "ok", transId: 1,
      }),
    });
  const status = async () =>
    (await json(await app.request(`/api/payments/${order.orderId}`, { headers: H("u1") }))).data.status;

  assert.equal((await ipn()).status, 401);
  assert.equal((await ipn("u2")).status, 400);
  assert.equal(await status(), "pending");
  assert.equal((await ipn("u1")).status, 204);
  assert.equal(await status(), "paid");
});

test("a real momo callback needs no user, only its signature", async () => {
  const keep = { ...process.env };
  Object.assign(process.env, { MOMO_MOCK: "false", MOMO_ACCESS_KEY: "a", MOMO_SECRET_KEY: "s" });
  try {
    const res = await app.request("/api/payments/momo/ipn", {
      method: "POST", headers: H(), body: JSON.stringify({ orderId: "x", signature: "bad" }),
    });
    assert.equal(res.status, 400);
    assert.equal((await json(res)).message, "Invalid MoMo IPN signature");
  } finally {
    process.env.MOMO_MOCK = keep.MOMO_MOCK;
    for (const k of ["MOMO_ACCESS_KEY", "MOMO_SECRET_KEY"])
      if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k];
  }
});
