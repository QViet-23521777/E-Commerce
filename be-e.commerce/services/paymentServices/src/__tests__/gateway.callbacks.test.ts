import { PAYMENT_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { pointsTransactions } from "../db/schema";
import {
  cancelOrder,
  claimCallback,
  createMomoPaymentSession,
  createVnpayPaymentSession,
  processMomoIpn,
  processVnpayCallback,
} from "../services/payment.service";
import { findPayment } from "../services/payment.store";
import { getMomoPartnerCode } from "../services/momo.service";
import { verifyVnpaySignature } from "../services/vnpay.service";
import { mockInventory, MockInventoryOptions } from "./helpers/fetchMock";
import { signVnpayQuery } from "./helpers/vnpaySign";

before(setupTestDb);
beforeEach(() => resetTables(...PAYMENT_TABLES));
after(teardownTestDb);

let inv: ReturnType<typeof mockInventory> | undefined;
afterEach(() => {
  inv?.restore();
  inv = undefined;
});

const shop = (): MockInventoryOptions => ({
  inventories: { inv1: { price: 50000, name: "Cup", sellerId: "s1", quantity: 10 } },
});
const momoOrder = async (userId = "u1") =>
  (await createMomoPaymentSession(userId, { items: [{ productId: "inv1", quantity: 2 }] })) as any;
const ipn = (order: any, over: Record<string, unknown> = {}) => ({
  orderId: order.orderId,
  partnerCode: getMomoPartnerCode(),
  amount: order.amount,
  resultCode: 0,
  message: "ok",
  transId: 123,
  ...over,
});
const callbackIsNull = async (orderId: string) =>
  (await getDb().execute(sql`select gw_callback_payload is null as n from payments where order_id = ${orderId}`))
    .rows[0].n;

test("signVnpayQuery matches the service's verifier", () => {
  assert.equal(verifyVnpaySignature(signVnpayQuery({ vnp_TxnRef: "x", vnp_Amount: "100", vnp_OrderInfo: "a b" })), true);
});

test("momo create stores a pending order with mock urls", async () => {
  inv = mockInventory(shop());
  const res = await momoOrder();
  assert.equal(res.status, "pending");
  assert.ok(res.payUrl.includes(res.orderId));
  assert.equal(res.partnerCode, getMomoPartnerCode());
  assert.equal(res.amount, 100000);
  const doc = (await findPayment({ orderId: res.orderId }))!;
  assert.equal(res.requestId, doc.gateway.meta?.requestId);
  assert.equal(doc.items[0].sellerId, "s1");
  assert.equal(inv.calls.buy, 0);
});

test("momo success IPN pays once even when fired twice", async () => {
  inv = mockInventory(shop());
  const order = await momoOrder();
  // The loser either sees the paid order or is told to retry — never a 2nd deduction.
  const raced = await Promise.allSettled([processMomoIpn(ipn(order)), processMomoIpn(ipn(order))]);
  for (const r of raced) {
    if (r.status === "rejected") assert.equal(r.reason.message, "Order is busy, retry");
  }
  assert.ok(raced.some((r) => r.status === "fulfilled"));
  assert.equal(inv.calls.buy, 1);
  assert.equal(inv.stock.inv1, 8);
  const doc = (await findPayment({ orderId: order.orderId }))!;
  assert.equal(doc.status, "paid");
  assert.equal(doc.fulfillmentStatus, "to_confirm");
  assert.ok(doc.paidAt instanceof Date);
  assert.equal(doc.pointsAwarded, 100);
  assert.equal(doc.gateway.transactionId, "123");
  assert.equal((await getDb().select().from(pointsTransactions)).length, 1);

  await processMomoIpn(ipn(order, { resultCode: 1006 }));
  assert.equal((await findPayment({ orderId: order.orderId }))!.status, "paid");
});

test("momo IPN guards", async () => {
  inv = mockInventory(shop());
  const order = await momoOrder();
  await assert.rejects(processMomoIpn(ipn(order, { orderId: "nope" })), { message: "Payment not found" });
  await assert.rejects(processMomoIpn(ipn(order, { partnerCode: "OTHER" })), { message: "Partner code mismatch" });
  await assert.rejects(processMomoIpn(ipn(order, { amount: 1 })), { message: "Payment amount mismatch" });
});

test("inventory failure releases the claim", async () => {
  const opts = { ...shop(), failBuy: true };
  inv = mockInventory(opts);
  const order = await momoOrder();
  await assert.rejects(processMomoIpn(ipn(order)));
  assert.equal(await callbackIsNull(order.orderId), true);
  assert.equal((await findPayment({ orderId: order.orderId }))!.status, "pending");

  opts.failBuy = false;
  await processMomoIpn(ipn(order));
  assert.equal((await findPayment({ orderId: order.orderId }))!.status, "paid");
});

test("a failed points transaction gives the stock back", async () => {
  inv = mockInventory(shop());
  const order = await momoOrder("boom");
  await getDb().execute(sql`create or replace function boom_wallet() returns trigger as $$
    begin if new.user_id = 'boom' then raise exception 'boom'; end if; return new; end $$ language plpgsql`);
  await getDb().execute(sql`create trigger boom_wallet before insert or update on wallets for each row execute function boom_wallet()`);
  try {
    await assert.rejects(processMomoIpn(ipn(order)));
    assert.equal(inv.calls.buy, 1);
    assert.equal(inv.calls.restore, 1);
    assert.equal(inv.stock.inv1, 10);
    assert.equal((await findPayment({ orderId: order.orderId }))!.status, "pending");
    assert.equal(await callbackIsNull(order.orderId), true);
  } finally {
    await getDb().execute(sql`drop trigger if exists boom_wallet on wallets`);
    await getDb().execute(sql`drop function if exists boom_wallet()`);
  }
});

test("momo failed IPN marks the order failed", async () => {
  inv = mockInventory(shop());
  const order = await momoOrder();
  await processMomoIpn(ipn(order, { resultCode: 1006 }));
  const doc = (await findPayment({ orderId: order.orderId }))!;
  assert.equal(doc.status, "failed");
  assert.ok(doc.failedAt instanceof Date);
  assert.equal(inv.calls.buy, 0);
});

test("amount-only momo order (no items) pays without inventory or points", async () => {
  inv = mockInventory(shop());
  const order: any = await createMomoPaymentSession("u1", { amount: 30000 });
  await processMomoIpn(ipn(order));
  const doc = (await findPayment({ orderId: order.orderId }))!;
  assert.equal(doc.status, "paid");
  assert.equal(doc.pointsAwarded, 0);
  assert.equal(inv.calls.buy, 0);
});

test("vnpay ipn and return race", async () => {
  inv = mockInventory(shop());
  const order: any = await createVnpayPaymentSession("u1", { amount: 120000 }, "127.0.0.1");
  assert.equal(order.status, "pending");
  const q = signVnpayQuery({
    vnp_TxnRef: order.orderId,
    vnp_Amount: String(120000 * 100),
    vnp_ResponseCode: "00",
    vnp_TransactionStatus: "00",
    vnp_TransactionNo: "999",
  });
  const codes = (await Promise.all([processVnpayCallback(q), processVnpayCallback(q)])).map((r) => r.RspCode);
  // Loser: "02" if the winner already committed, "99" (VNPay retries) if still in flight.
  assert.equal(codes.filter((c) => c === "00").length, 1);
  assert.ok(codes.every((c) => ["00", "02", "99"].includes(c)), codes.join(","));
  assert.equal(inv.calls.buy, 0);
  assert.equal((await findPayment({ orderId: order.orderId }))!.status, "paid");

  assert.equal((await processVnpayCallback({ ...q, vnp_SecureHash: "bad" })).RspCode, "97");
  assert.equal((await processVnpayCallback(signVnpayQuery({ ...q, vnp_TxnRef: "nope" }))).RspCode, "01");
  assert.equal((await processVnpayCallback(signVnpayQuery({ ...q, vnp_Amount: "1" }))).RspCode, "04");
});

const setClaim = (orderId: string, age: "fresh" | "stale") =>
  getDb().execute(sql`update payments set gw_callback_payload = '{"x":1}'::jsonb,
    gw_callback_at = ${age === "stale" ? sql`now() - interval '3 minutes'` : sql`now()`}
    where order_id = ${orderId}`);

test("a stale claim left on a pending order is taken over", async () => {
  inv = mockInventory(shop());
  const order = await momoOrder();
  await setClaim(order.orderId, "stale");
  await processMomoIpn(ipn(order));
  assert.equal((await findPayment({ orderId: order.orderId }))!.status, "paid");
  assert.equal(inv.calls.buy, 1);
});

test("a fresh claim on a pending order asks the gateway to retry", async () => {
  inv = mockInventory(shop());
  const order = await momoOrder();
  await setClaim(order.orderId, "fresh");
  await assert.rejects(processMomoIpn(ipn(order)), { message: "Order is busy, retry" });

  const v: any = await createVnpayPaymentSession("u1", { amount: 120000 }, "127.0.0.1");
  await setClaim(v.orderId, "fresh");
  const q = signVnpayQuery({
    vnp_TxnRef: v.orderId, vnp_Amount: "12000000", vnp_ResponseCode: "00", vnp_TransactionStatus: "00",
  });
  assert.equal((await processVnpayCallback(q)).RspCode, "99");
  assert.equal(inv.calls.buy, 0);
});

test("a late success IPN does not revive a cancelled order", async () => {
  inv = mockInventory(shop());
  const order = await momoOrder();
  await cancelOrder(order.orderId, "u1");
  await processMomoIpn(ipn(order));
  const doc = (await findPayment({ orderId: order.orderId }))!;
  assert.equal(doc.fulfillmentStatus, "cancelled");
  assert.equal(doc.pointsAwarded, 0);
  assert.equal(inv.calls.buy, 0);
});

test("claimCallback is atomic under direct race", async () => {
  inv = mockInventory(shop());
  const order = await momoOrder();
  const doc = (await findPayment({ orderId: order.orderId }))!;
  const results = await Promise.all([1, 2, 3, 4, 5].map((n) => claimCallback(doc.id, { n })));
  assert.equal(results.filter((r) => r !== null).length, 1);
});

test("a callback payload with NUL is rejected", async () => {
  inv = mockInventory(shop());
  const order = await momoOrder();
  await assert.rejects(processMomoIpn(ipn(order, { message: "a\u0000" })), { message: "Invalid IPN payload" });
  assert.equal((await findPayment({ orderId: order.orderId }))!.status, "pending");
  assert.equal(await callbackIsNull(order.orderId), true);

  const v: any = await createVnpayPaymentSession("u1", { amount: 120000 }, "127.0.0.1");
  const q = signVnpayQuery({
    vnp_TxnRef: v.orderId, vnp_Amount: "12000000", vnp_ResponseCode: "00",
    vnp_TransactionStatus: "00", vnp_OrderInfo: "a\u0000",
  });
  assert.equal((await processVnpayCallback(q)).RspCode, "99");
  assert.equal(await callbackIsNull(v.orderId), true);
});
