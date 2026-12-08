import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { setupTestDb, resetTables, teardownTestDb } from "./helpers/db";
import { setSellerAddressLookup } from "../lookup/seller";
import { outbox } from "../db/schema";
import { relayOnce } from "../events/outbox";
import { handleOrderEvent } from "../events/consumer";

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(async () => {
  setSellerAddressLookup(null);
  await teardownTestDb();
});
beforeEach(async () => {
  setSellerAddressLookup(async () => "Quận 7, TP. Hồ Chí Minh");
  await resetTables("shipments", "hub_staff", "outbox");
});

const count = async (table: string) =>
  Number(((await getDb().execute(sql.raw(`select count(*) c from ${table}`))).rows as any[])[0].c);

const orderBuf = (orderId: string) =>
  Buffer.from(
    JSON.stringify({
      eventId: `ev-${orderId}`,
      type: "order.processing",
      orderId,
      buyerId: "b1",
      sellerIds: ["s1"],
      shipping: { fullName: "A", phone: "0900000000", line1: "1 Cầu Giấy", city: "Hà Nội" },
      occurredAt: new Date().toISOString(),
    }),
  );

test("relayOnce sends pending rows once and marks them published", async () => {
  const db = getDb();
  for (const k of ["o1", "o2", "o3"])
    await db.insert(outbox).values({ topic: "tracking-events", key: k, payload: { orderId: k } });
  const calls: { topic: string; messages: { key: string; value: string }[] }[] = [];
  const send = async (topic: string, messages: { key: string; value: string }[]) => {
    calls.push({ topic, messages });
  };
  assert.equal(await relayOnce(db, send), 3);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].topic, "tracking-events");
  assert.deepEqual(
    calls[0].messages.map((m) => m.key),
    ["o1", "o2", "o3"],
  );
  assert.equal(calls[0].messages[0].value, JSON.stringify({ orderId: "o1" }));
  assert.equal(await relayOnce(db, send), 0);
  assert.equal(calls.length, 1);
});

test("a failing send leaves the rows unpublished for the next tick", async () => {
  const db = getDb();
  await db.insert(outbox).values({ topic: "t", key: "k", payload: { a: 1 } });
  await assert.rejects(
    relayOnce(db, async () => {
      throw new Error("kafka down");
    }),
    /kafka down/,
  );
  assert.equal(await count("outbox where published_at is null"), 1);
  assert.equal(await relayOnce(db, async () => {}), 1);
});

test("handleOrderEvent creates a shipment for order.processing and ignores junk", async () => {
  await handleOrderEvent(orderBuf("o1"));
  assert.equal(await count("shipments"), 1);
  await handleOrderEvent(Buffer.from("{bad"));
  await handleOrderEvent(Buffer.from(JSON.stringify({ type: "x" })));
  await handleOrderEvent(null);
  assert.equal(await count("shipments"), 1);
});

test("handleOrderEvent replayed does not duplicate", async () => {
  await handleOrderEvent(orderBuf("o1"));
  await handleOrderEvent(orderBuf("o1"));
  assert.equal(await count("shipments"), 1);
});

test("handleOrderEvent rethrows when the shipment write fails", async () => {
  setSellerAddressLookup(async () => {
    throw new Error("connection refused");
  });
  await assert.rejects(handleOrderEvent(orderBuf("o9")), /connection refused/);
});

test("handleOrderEvent skips an order.processing payload missing required fields", async () => {
  await handleOrderEvent(Buffer.from(JSON.stringify({ type: "order.processing", orderId: "o1" })));
  assert.equal(await count("shipments"), 0);
});

test("handleOrderEvent keeps a numeric map pin and ignores a malformed one", async () => {
  const withPin = (orderId: string, lat: unknown, lng: unknown) => {
    const e = JSON.parse(orderBuf(orderId).toString());
    e.shipping.lat = lat;
    e.shipping.lng = lng;
    return Buffer.from(JSON.stringify(e));
  };
  await handleOrderEvent(withPin("o1", 21.0381, 105.7826));
  await handleOrderEvent(withPin("o2", "21", "105"));
  const rows = (await getDb().execute(sql.raw(`select order_id, dest_lat from shipments order by order_id`)))
    .rows as any[];
  assert.deepEqual(rows.map((r) => r.order_id), ["o1", "o2"]);
  assert.equal(rows[0].dest_lat, 21.0381);
  assert.equal(rows[1].dest_lat, 21.0333); // HN-CG
});
