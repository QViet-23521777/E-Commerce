import { PAYMENT_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { outbox } from "../db/schema";
import {
  advanceFulfillment,
  applyTrackingEvent,
  cancelOrder,
  TrackingEventMessage,
} from "../services/payment.service";
import { findPayment, insertPayment } from "../services/payment.store";
import { cancelShipment, setTrackingCancel } from "../services/tracking.client";
import { findWallet } from "../services/wallet.service";
import { cancelOrderController } from "../controllers/payment.controller";
import { handleTrackingMessage } from "../events/consumer";
import { relayOnce } from "../events/outbox";
import { mockInventory } from "./helpers/fetchMock";

before(setupTestDb);
beforeEach(() => resetTables(...PAYMENT_TABLES));
after(teardownTestDb);

let inv: ReturnType<typeof mockInventory> | undefined;
const realFetch = globalThis.fetch;
afterEach(() => {
  inv?.restore();
  inv = undefined;
  setTrackingCancel(null);
  globalThis.fetch = realFetch;
});

let seq = 0;
const paidOrder = (over: Record<string, unknown> = {}) =>
  insertPayment(getDb(), {
    userId: "u1",
    provider: "wallet",
    orderId: `O-${++seq}`,
    amount: 1000,
    orderInfo: "x",
    status: "paid",
    shippingAddress: { fullName: "An", phone: "0900", line1: "1 Le Loi", city: "Hanoi" },
    items: [
      { productId: "inv1", name: "Cup", quantity: 1, unitPrice: 500, totalPrice: 500, sellerId: "s1" },
      { productId: "inv2", name: "Mug", quantity: 1, unitPrice: 500, totalPrice: 500, sellerId: "s1" },
      { productId: "inv3", name: "Pen", quantity: 1, unitPrice: 0, totalPrice: 0, sellerId: "s2" },
      { productId: "inv4", name: "Ink", quantity: 1, unitPrice: 0, totalPrice: 0, sellerId: null },
    ],
    ...over,
  });

const oneItem = [{ productId: "inv1", name: "Cup", quantity: 1, unitPrice: 1000, totalPrice: 1000, sellerId: "s1" }];
const rows = () => getDb().select().from(outbox);
const status = async (orderId: string) => (await findPayment({ orderId }))!.fulfillmentStatus;
const event = (orderId: string, scan: string, over: Record<string, unknown> = {}): TrackingEventMessage =>
  ({
    eventId: `e-${++seq}`,
    type: "tracking.event",
    orderId,
    buyerId: "u1",
    sellerIds: ["s1"],
    scan,
    hubName: null,
    shipmentStatus: scan,
    eta: null,
    occurredAt: new Date().toISOString(),
    ...over,
  }) as TrackingEventMessage;

test("confirm writes exactly one order.processing row with buyer, sellers and shipping", async () => {
  const o = await paidOrder();
  await advanceFulfillment(o.orderId, "s1", "confirm");
  const r = await rows();
  assert.equal(r.length, 1);
  assert.equal(r[0].topic, "order-events");
  assert.equal(r[0].key, o.orderId);
  assert.equal(r[0].publishedAt, null);
  const p = r[0].payload as any;
  assert.equal(p.type, "order.processing");
  assert.equal(p.orderId, o.orderId);
  assert.equal(p.buyerId, "u1");
  assert.deepEqual([...p.sellerIds].sort(), ["s1", "s2"]);
  assert.deepEqual(p.shipping, { fullName: "An", phone: "0900", line1: "1 Le Loi", city: "Hanoi", lat: null, lng: null });
  assert.equal(typeof p.eventId, "string");
  assert.ok(!Number.isNaN(Date.parse(p.occurredAt)));
});

test("confirm without a shipping address defaults every shipping field to an empty string", async () => {
  const o = await paidOrder({ shippingAddress: undefined });
  await advanceFulfillment(o.orderId, "s1", "confirm");
  const p = (await rows())[0].payload as any;
  assert.deepEqual(p.shipping, { fullName: "", phone: "", line1: "", city: "", lat: null, lng: null });
});

test("a checkout with lat/lng stores them and order.processing carries them", async () => {
  const o = await paidOrder({
    shippingAddress: { fullName: "An", phone: "0900", line1: "1 Le Loi", city: "Hanoi", lat: 21.0285, lng: 105.8542 },
  });
  assert.equal((await findPayment({ orderId: o.orderId }))!.shippingAddress!.lat, 21.0285);
  await advanceFulfillment(o.orderId, "s1", "confirm");
  const p = (await rows())[0].payload as any;
  assert.equal(p.shipping.lat, 21.0285);
  assert.equal(p.shipping.lng, 105.8542);
});

test("a checkout without a pin sends lat/lng null", async () => {
  const o = await paidOrder();
  const stored = (await findPayment({ orderId: o.orderId }))!.shippingAddress!;
  assert.equal(stored.lat, null);
  assert.equal(stored.lng, null);
  await advanceFulfillment(o.orderId, "s1", "confirm");
  const p = (await rows())[0].payload as any;
  assert.equal(p.shipping.lat, null);
  assert.equal(p.shipping.lng, null);
});

test("a confirm that fails (wrong status) writes no outbox row", async () => {
  const o = await paidOrder({ fulfillmentStatus: "processing" });
  await assert.rejects(advanceFulfillment(o.orderId, "s1", "confirm"));
  const pending = await paidOrder({ status: "pending" });
  await assert.rejects(advanceFulfillment(pending.orderId, "s1", "confirm"));
  assert.equal((await rows()).length, 0);
});

test("ship and deliver write no outbox row", async () => {
  const o = await paidOrder({ fulfillmentStatus: "processing" });
  await advanceFulfillment(o.orderId, "s1", "ship", "T1");
  await advanceFulfillment(o.orderId, "s1", "deliver");
  assert.equal((await rows()).length, 0);
});

test("cancel of a processing order before pickup calls tracking and refunds", async () => {
  inv = mockInventory({ inventories: { inv1: { price: 500, name: "Cup", quantity: 5 } } });
  const o = await paidOrder({ fulfillmentStatus: "processing", items: oneItem });
  const calls: string[] = [];
  setTrackingCancel(async (id) => {
    calls.push(id);
    return "cancelled";
  });
  const res: any = await cancelOrder(o.orderId, "u1");
  assert.equal(res.fulfillmentStatus, "cancelled");
  assert.deepEqual(calls, [o.orderId]);
  assert.equal((await findWallet("u1"))!.balance, 1000);
});

test("cancel after pickup is refused with the carrier message and refunds nothing", async () => {
  const o = await paidOrder({ fulfillmentStatus: "processing" });
  setTrackingCancel(async () => "too_late");
  await assert.rejects(cancelOrder(o.orderId, "u1"), {
    message: "Đơn đã được giao cho đơn vị vận chuyển, không thể huỷ",
  });
  assert.equal(await status(o.orderId), "processing");
  assert.equal(await findWallet("u1"), null);

  const app = new Hono();
  app.post("/:orderId/cancel", (c) => {
    c.set("user" as never, { id: "u1" } as never);
    return cancelOrderController(c);
  });
  const res = await app.request(`/${o.orderId}/cancel`, { method: "POST" });
  assert.equal(res.status, 409);
});

test("cancel while tracking is unreachable is refused and the order stays processing", async () => {
  const o = await paidOrder({ fulfillmentStatus: "processing" });
  setTrackingCancel(async () => {
    throw new Error("ECONNREFUSED");
  });
  await assert.rejects(cancelOrder(o.orderId, "u1"), {
    message: "Không huỷ được đơn lúc này, vui lòng thử lại",
  });
  assert.equal(await status(o.orderId), "processing");
  assert.equal(await findWallet("u1"), null);

  const app = new Hono();
  app.post("/:orderId/cancel", (c) => {
    c.set("user" as never, { id: "u1" } as never);
    return cancelOrderController(c);
  });
  const res = await app.request(`/${o.orderId}/cancel`, { method: "POST" });
  assert.equal(res.status, 503);
});

test("cancel of a to_confirm order never calls tracking", async () => {
  inv = mockInventory({ inventories: { inv1: { price: 500, name: "Cup", quantity: 5 } } });
  const o = await paidOrder({ items: oneItem });
  let called = 0;
  setTrackingCancel(async () => {
    called++;
    return "cancelled";
  });
  await cancelOrder(o.orderId, "u1");
  assert.equal(called, 0);
});

test("the tracking client maps 200, 409 and every other outcome", async () => {
  const reply = (code: number) => async () => new Response("{}", { status: code });
  const seen: any[] = [];
  globalThis.fetch = (async (url: any, init: any) => {
    seen.push({ url: String(url), init });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  assert.equal(await cancelShipment("O/1"), "cancelled");
  assert.match(seen[0].url, /\/internal\/shipments\/O%2F1\/cancel$/);
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.headers["x-internal-secret"], process.env.INTERNAL_SECRET);

  globalThis.fetch = reply(409) as typeof fetch;
  assert.equal(await cancelShipment("O-1"), "too_late");
  for (const code of [401, 403, 500, 502]) {
    globalThis.fetch = reply(code) as typeof fetch;
    await assert.rejects(cancelShipment("O-1"), { message: "Không huỷ được đơn lúc này, vui lòng thử lại" });
  }
  globalThis.fetch = (async () => {
    throw new Error("ECONNREFUSED");
  }) as typeof fetch;
  await assert.rejects(cancelShipment("O-1"), { message: "Không huỷ được đơn lúc này, vui lòng thử lại" });
});

test("picked_up moves processing → shipped; replaying it changes nothing", async () => {
  const o = await paidOrder({ fulfillmentStatus: "processing" });
  await applyTrackingEvent(event(o.orderId, "picked_up"));
  assert.equal(await status(o.orderId), "shipped");
  await applyTrackingEvent(event(o.orderId, "picked_up"));
  assert.equal(await status(o.orderId), "shipped");
});

test("delivered before shipped is ignored; after shipped it moves to delivered", async () => {
  const o = await paidOrder({ fulfillmentStatus: "processing" });
  await applyTrackingEvent(event(o.orderId, "delivered"));
  assert.equal(await status(o.orderId), "processing");
  await applyTrackingEvent(event(o.orderId, "picked_up"));
  await applyTrackingEvent(event(o.orderId, "delivered"));
  assert.equal(await status(o.orderId), "delivered");
});

test("other scan types and other message types are ignored", async () => {
  const o = await paidOrder({ fulfillmentStatus: "processing" });
  await applyTrackingEvent(event(o.orderId, "arrived_hub"));
  await applyTrackingEvent({ ...event(o.orderId, "picked_up"), type: "something.else" } as any);
  assert.equal(await status(o.orderId), "processing");
});

test("a cancelled order ignores tracking events", async () => {
  const o = await paidOrder({ fulfillmentStatus: "cancelled" });
  await applyTrackingEvent(event(o.orderId, "picked_up"));
  await applyTrackingEvent(event(o.orderId, "delivered"));
  assert.equal(await status(o.orderId), "cancelled");
});

test("the consumer skips bad messages and rethrows database failures", async () => {
  const o = await paidOrder({ fulfillmentStatus: "processing" });
  await handleTrackingMessage(Buffer.from("not json"));
  await handleTrackingMessage(Buffer.from(JSON.stringify({ type: "nope" })));
  await handleTrackingMessage(Buffer.from(JSON.stringify({ type: "tracking.event", scan: "picked_up" })));
  await handleTrackingMessage(null);
  assert.equal(await status(o.orderId), "processing");
  await handleTrackingMessage(Buffer.from(JSON.stringify(event(o.orderId, "picked_up"))));
  assert.equal(await status(o.orderId), "shipped");

  const orig = getDb().update;
  (getDb() as any).update = () => {
    throw new Error("db down");
  };
  try {
    await assert.rejects(handleTrackingMessage(Buffer.from(JSON.stringify(event(o.orderId, "delivered")))), {
      message: "db down",
    });
  } finally {
    (getDb() as any).update = orig;
  }
});

test("relayOnce publishes unpublished rows once and a failed send leaves them", async () => {
  const o = await paidOrder();
  await advanceFulfillment(o.orderId, "s1", "confirm");
  await assert.rejects(
    relayOnce(getDb(), async () => {
      throw new Error("kafka down");
    }),
  );
  assert.equal((await rows())[0].publishedAt, null);
  const sent: any[] = [];
  assert.equal(await relayOnce(getDb(), async (t, m) => void sent.push([t, m])), 1);
  assert.equal(sent[0][0], "order-events");
  assert.equal(sent[0][1][0].key, o.orderId);
  assert.equal(await relayOnce(getDb(), async () => assert.fail("nothing left")), 0);
});
