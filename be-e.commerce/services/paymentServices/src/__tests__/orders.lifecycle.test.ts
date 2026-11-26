import { PAYMENT_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { advanceFulfillment, cancelOrder, checkoutWithWallet } from "../services/payment.service";
import { findPayment, insertPayment } from "../services/payment.store";
import { creditWallet, findWallet } from "../services/wallet.service";
import { advanceFulfillmentController, cancelOrderController } from "../controllers/payment.controller";
import { mockInventory, MockInventoryOptions } from "./helpers/fetchMock";

before(setupTestDb);
beforeEach(() => resetTables(...PAYMENT_TABLES));
after(teardownTestDb);

let inv: ReturnType<typeof mockInventory> | undefined;
afterEach(() => {
  inv?.restore();
  inv = undefined;
});

const shop = (over: Partial<MockInventoryOptions> = {}): MockInventoryOptions => ({
  inventories: { inv1: { price: 50000, name: "Cup", sellerId: "s1", quantity: 10 } },
  ...over,
});
const walletOrder = async () => {
  await creditWallet("u1", 200000);
  return (await checkoutWithWallet("u1", { items: [{ productId: "inv1", quantity: 2 }] })) as any;
};
let seq = 0;
const paidOrder = (over: Record<string, unknown> = {}) =>
  insertPayment(getDb(), {
    userId: "u1",
    provider: "momo",
    orderId: `O-${++seq}`,
    amount: 1000,
    orderInfo: "x",
    status: "paid",
    items: [{ productId: "inv1", name: "Cup", quantity: 1, unitPrice: 1000, totalPrice: 1000, sellerId: "s1" }],
    ...over,
  });

const app = new Hono();
app.patch("/:orderId/fulfillment", (c) => {
  c.set("user" as never, { id: c.req.header("x-user-id") } as never);
  return advanceFulfillmentController(c);
});
app.post("/:orderId/cancel", (c) => {
  c.set("user" as never, { id: c.req.header("x-user-id") } as never);
  return cancelOrderController(c);
});
const patch = (orderId: string, user: string, body: unknown) =>
  app.request(`/${encodeURIComponent(orderId)}/fulfillment`, {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-user-id": user },
    body: JSON.stringify(body),
  });

test("seller advances an order through the flow", async () => {
  const o = await paidOrder();
  assert.equal(((await advanceFulfillment(o.orderId, "s1", "confirm")) as any).fulfillmentStatus, "processing");
  const shipped: any = await advanceFulfillment(o.orderId, "s1", "ship", "T1");
  assert.equal(shipped.fulfillmentStatus, "shipped");
  assert.equal(shipped.trackingNo, "T1");
  assert.equal(((await advanceFulfillment(o.orderId, "s1", "deliver")) as any).fulfillmentStatus, "delivered");

  const fresh = await paidOrder();
  await assert.rejects(advanceFulfillment(fresh.orderId, "s1", "ship"), {
    message: 'Cannot ship an order in status "to_confirm"',
  });
  await assert.rejects(advanceFulfillment(fresh.orderId, "s1", "x" as any), { message: "Invalid fulfillment action" });
  await assert.rejects(advanceFulfillment(fresh.orderId, "s9", "confirm"), { message: "Payment not found" });
  const pending = await paidOrder({ status: "pending" });
  await assert.rejects(advanceFulfillment(pending.orderId, "s1", "confirm"), { message: "Order is not paid" });
  await assert.rejects(advanceFulfillment("o\u0000", "s1", "confirm"), { message: "Payment not found" });
});

test("cancelling a wallet order refunds and restores once", async () => {
  inv = mockInventory(shop());
  const o = await walletOrder();
  assert.equal((await findWallet("u1"))!.balance, 100000);
  const [a, b]: any[] = await Promise.all([cancelOrder(o.orderId, "u1"), cancelOrder(o.orderId, "u1")]);
  assert.equal(a.fulfillmentStatus, "cancelled");
  assert.equal(b.fulfillmentStatus, "cancelled");
  assert.equal((await findWallet("u1"))!.balance, 200000);
  assert.equal(inv.calls.restore, 1);
  assert.equal(inv.stock.inv1, 10);
  const doc = (await findPayment({ orderId: o.orderId }))!;
  assert.ok(doc.refundedAt instanceof Date);
  assert.ok(doc.cancelledAt instanceof Date);
});

test("cancel rules", async () => {
  const shipped = await paidOrder({ fulfillmentStatus: "shipped" });
  await assert.rejects(cancelOrder(shipped.orderId, "u1"), {
    message: 'Cannot cancel an order that is already "shipped"',
  });
  const o = await paidOrder();
  await assert.rejects(cancelOrder(o.orderId, "stranger"), { message: "Payment not found" });
  const bySeller: any = await cancelOrder(o.orderId, "s1");
  assert.equal(bySeller.fulfillmentStatus, "cancelled");
  assert.equal(bySeller.refundedAt, null);
});

test("restore failure keeps the order active", async () => {
  const opts = shop();
  inv = mockInventory(opts);
  const o = await walletOrder();
  opts.failRestore = true;
  await assert.rejects(cancelOrder(o.orderId, "u1"));
  assert.equal((await findPayment({ orderId: o.orderId }))!.fulfillmentStatus, "to_confirm");
  assert.equal((await findWallet("u1"))!.balance, 100000);
});

test("a failed refund does not give the stock back", async () => {
  inv = mockInventory(shop());
  await creditWallet("boom", 200000);
  const o: any = await checkoutWithWallet("boom", { items: [{ productId: "inv1", quantity: 2 }] });
  await getDb().execute(sql`create or replace function boom_wallet() returns trigger as $$
    begin if new.user_id = 'boom' then raise exception 'boom'; end if; return new; end $$ language plpgsql`);
  await getDb().execute(sql`create trigger boom_wallet before update on wallets for each row execute function boom_wallet()`);
  try {
    await assert.rejects(cancelOrder(o.orderId, "boom"));
    assert.equal(inv.calls.restore, 0, "stock must not be restored for an order that stays active");
    assert.equal(inv.stock.inv1, 8);
    assert.equal((await findPayment({ orderId: o.orderId }))!.fulfillmentStatus, "to_confirm");
  } finally {
    await getDb().execute(sql`drop trigger if exists boom_wallet on wallets`);
    await getDb().execute(sql`drop function if exists boom_wallet()`);
  }
});

test("a locked order answers busy", async () => {
  const o = await paidOrder();
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let locked!: () => void;
  const isLocked = new Promise<void>((r) => (locked = r));
  const holder = getDb().transaction(async (tx) => {
    await tx.execute(sql`select 1 from payments where order_id = ${o.orderId} for update`);
    locked();
    await held;
  });
  await isLocked;
  try {
    await assert.rejects(advanceFulfillment(o.orderId, "s1", "confirm"), { message: "Order is busy, retry" });
    const res = await patch(o.orderId, "s1", { action: "confirm" });
    assert.equal(res.status, 409);
    assert.equal(((await res.json()) as any).message, "Order is busy, retry");
  } finally {
    release();
    await holder;
  }
  assert.equal(((await advanceFulfillment(o.orderId, "s1", "confirm")) as any).fulfillmentStatus, "processing");
});

test("trackingNo must be a clean string", async () => {
  const o = await paidOrder({ fulfillmentStatus: "processing" });
  for (const trackingNo of [5, "T\u0000"]) {
    const res = await patch(o.orderId, "s1", { action: "ship", trackingNo });
    assert.equal(res.status, 400, JSON.stringify(trackingNo));
    assert.equal(((await res.json()) as any).message, "trackingNo must be a string without NUL");
  }
});

test("slow restores do not block a second cancel forever", async () => {
  inv = mockInventory(shop({ restoreDelayMs: 300 }));
  const o = await walletOrder();
  const [a, b]: any[] = await Promise.all([cancelOrder(o.orderId, "u1"), cancelOrder(o.orderId, "u1")]);
  assert.equal(a.fulfillmentStatus, "cancelled");
  assert.equal(b.fulfillmentStatus, "cancelled");
  assert.equal(inv.calls.restore, 1);
  assert.equal((await findWallet("u1"))!.balance, 200000);
});
