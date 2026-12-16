import { PAYMENT_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { findPayment, insertPayment, NewPayment, updatePayment } from "../services/payment.store";
import {
  getPaymentForUser,
  getSellerOrderById,
  listOrdersForBuyer,
  listOrdersForSeller,
} from "../services/payment.service";
import { VNPAY_PARTNER_CODE } from "../services/vnpay.service";

before(setupTestDb);
beforeEach(() => resetTables(...PAYMENT_TABLES));
after(teardownTestDb);

let seq = 0;
const item = (sellerId: string, price = 100, quantity = 1) => ({
  productId: `inv-${++seq}`,
  name: `item ${seq}`,
  quantity,
  unitPrice: price,
  totalPrice: price * quantity,
  sellerId,
  image: null,
  catalogProductId: `cat-${seq}`,
});
const order = (over: Partial<NewPayment> = {}): NewPayment => ({
  userId: "u1",
  provider: "momo",
  orderId: `O-${++seq}`,
  amount: 1000,
  orderInfo: "info",
  ...over,
});

// Keys and order of normalizePaymentResponse, from the Mongo baseline.
const RESPONSE_KEYS = [
  "id", "orderId", "requestId", "userId", "provider", "partnerCode", "amount", "status",
  "fulfillmentStatus", "orderInfo", "shippingAddress", "shippingMethod", "trackingNo", "payUrl",
  "deeplink", "qrCodeUrl", "resultCode", "message", "transId", "items", "createdAt", "updatedAt",
  "paidAt", "failedAt", "cancelledAt", "refundedAt",
];
const ITEM_KEYS = ["productId", "name", "quantity", "unitPrice", "totalPrice", "sellerId", "image", "catalogProductId"];

test("insertPayment round-trips the document shape", async () => {
  const doc = await insertPayment(getDb(), order({
    orderId: "O-shape",
    items: [item("s1"), item("s2")],
    shippingAddress: { fullName: "B", city: "HCM" },
    gateway: { returnUrl: "r", meta: { requestId: "q" }, callbackPayload: null },
  }));
  const found = (await findPayment({ orderId: "O-shape" }))!;
  assert.equal(found.id, doc.id);
  assert.deepEqual(found.items.map((i) => i.sellerId), ["s1", "s2"]);
  assert.deepEqual(Object.keys(found.items[0]), ITEM_KEYS);
  assert.deepEqual(found.shippingAddress, { fullName: "B", phone: "", line1: "", city: "HCM", zip: "", lat: null, lng: null });
  assert.equal(found.gateway.callbackPayload, null);
  assert.equal(found.gateway.returnUrl, "r");
  assert.deepEqual(found.gateway.meta, { requestId: "q" });
  const raw = await getDb().execute(
    sql`select gw_callback_payload is null as n from payments where order_id = 'O-shape'`,
  );
  assert.equal(raw.rows[0].n, true, "SQL NULL, not jsonb 'null'");

  assert.equal((await insertPayment(getDb(), order({ orderId: "O-noaddr" }))).shippingAddress, null);
  assert.deepEqual((await insertPayment(getDb(), order({ orderId: "O-empty", shippingAddress: {} }))).shippingAddress, {
    fullName: "", phone: "", line1: "", city: "", zip: "", lat: null, lng: null,
  });
});

test("updatePayment flattens gateway fields", async () => {
  const doc = await insertPayment(getDb(), order({ items: [item("s1")] }));
  const up = await updatePayment(getDb(), doc.id, {
    status: "paid",
    paidAt: sql`now()`,
    gateway: { resultCode: "0", transactionId: "123" },
  });
  assert.equal(up.status, "paid");
  assert.ok(up.paidAt instanceof Date);
  assert.equal(up.gateway.resultCode, "0");
  assert.equal(up.items.length, 1);
});

test("normalizePaymentResponse keeps legacy keys", async () => {
  const m = await insertPayment(getDb(), order({
    gateway: { resultCode: "0", transactionId: "123", meta: { partnerCode: "MOMOX", requestId: "R1" } },
  }));
  const res: any = await getPaymentForUser(m.orderId, "u1");
  assert.deepEqual(Object.keys(res), RESPONSE_KEYS);
  assert.equal(res.id, m.id);
  assert.equal(res.resultCode, 0);
  assert.equal(res.transId, 123);
  assert.equal(res.partnerCode, "MOMOX");
  assert.equal(res.requestId, "R1");

  const w = await insertPayment(getDb(), order({ provider: "wallet" }));
  const wr: any = await getPaymentForUser(w.orderId, "u1");
  assert.equal(wr.partnerCode, "WALLET");
  assert.equal(wr.requestId, w.orderId);
  const v = await insertPayment(getDb(), order({ provider: "vnpay" }));
  assert.equal(((await getPaymentForUser(v.orderId, "u1")) as any).partnerCode, VNPAY_PARTNER_CODE);
});

test("buyer and seller lists", async () => {
  const pending = await insertPayment(getDb(), order({ items: [item("s1")] }));
  const paid1 = await insertPayment(getDb(), order({ status: "paid", items: [item("s1", 100, 2), item("s2")] }));
  const paid2 = await insertPayment(getDb(), order({ status: "paid", fulfillmentStatus: "processing", items: [item("s1")] }));
  await insertPayment(getDb(), order({ userId: "u2", status: "paid", items: [item("s1")] }));

  const buyer = await listOrdersForBuyer("u1");
  assert.deepEqual(buyer.map((o: any) => o.orderId), [paid2.orderId, paid1.orderId, pending.orderId]);
  const toConfirm = await listOrdersForBuyer("u1", { status: "to_confirm" });
  assert.deepEqual(toConfirm.map((o: any) => o.orderId), [paid1.orderId, pending.orderId]);
  assert.equal((await listOrdersForBuyer("u1", { limit: -5 })).length, 1);

  const seller = await listOrdersForSeller("s1");
  assert.equal(seller.length, 3);
  assert.ok(seller.every((o: any) => o.status === "paid" && o.items.every((i: any) => i.sellerId === "s1")));
  const p1: any = seller.find((o: any) => o.orderId === paid1.orderId);
  assert.equal(p1.items.length, 1);
  assert.equal(p1.sellerSubtotal, 200);
  assert.equal((await listOrdersForSeller("s1", { status: "processing" })).length, 1);

  assert.equal(((await getSellerOrderById(paid1.orderId, "s2")) as any).sellerSubtotal, 100);
  await assert.rejects(getSellerOrderById(paid1.orderId, "s9"), { message: "Payment not found" });
});

test("getPaymentForUser is scoped", async () => {
  const p = await insertPayment(getDb(), order());
  await assert.rejects(getPaymentForUser(p.orderId, "u2"), { message: "Payment not found" });
  await assert.rejects(getPaymentForUser("o\u0000", "u1"), { message: "Payment not found" });
  assert.equal(await findPayment({ orderId: "o\u0000" }), null);
});
