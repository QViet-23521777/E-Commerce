import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { getSnapshot, saveSnapshot, SnapshotInput } from "../services/cart.services";

const input = (over: Partial<SnapshotInput> = {}): SnapshotInput => ({
  orderId: "O1",
  items: [{ productId: "p1", price: 1000, qty: 2 }],
  subtotal: 2000,
  discount: 0,
  total: 2000,
  method: "wallet",
  ...over,
});

before(setupTestDb);
beforeEach(() => resetTables("order_snapshots"));
after(teardownTestDb);

test("saveSnapshot returns null without an orderId", async () => {
  assert.equal(await saveSnapshot("u1", input({ orderId: "  " })), null);
});

test("saveSnapshot then getSnapshot round-trips with floored amounts", async () => {
  await saveSnapshot(
    "u1",
    input({
      subtotal: 2000.9,
      discount: -3,
      total: "1500" as unknown as number,
      method: "momo",
      couponCode: "C1",
    }),
  );
  const snap = await getSnapshot("u1", "O1");
  assert.equal(snap!.orderId, "O1");
  assert.equal(snap!.subtotal, 2000);
  assert.equal(snap!.discount, 0);
  assert.equal(snap!.total, 1500);
  assert.equal(snap!.method, "momo");
  assert.equal(snap!.couponCode, "C1");
  assert.ok(snap!.createdAt instanceof Date);
  assert.deepEqual(snap!.items, [{ productId: "p1", name: "", image: "", price: 1000, qty: 2 }]);
});

test("getSnapshot omits couponCode when none was saved", async () => {
  await saveSnapshot("u1", input());
  const snap = await getSnapshot("u1", "O1");
  assert.equal(snap!.couponCode, undefined);
  assert.ok(!JSON.stringify(snap).includes("couponCode"));
});

test("huge or infinite amounts are clamped instead of failing", async () => {
  await saveSnapshot(
    "u1",
    input({ subtotal: "1e400" as unknown as number, total: 1e21 }),
  );
  const snap = await getSnapshot("u1", "O1");
  assert.equal(snap!.subtotal, Number.MAX_SAFE_INTEGER);
  assert.equal(snap!.total, Number.MAX_SAFE_INTEGER);
});

test("unknown method falls back to wallet", async () => {
  await saveSnapshot("u1", input({ method: "cash" as "wallet" }));
  assert.equal((await getSnapshot("u1", "O1"))!.method, "wallet");
});

test("saving the same order twice keeps one row with the latest values but keeps the old coupon", async () => {
  await saveSnapshot("u1", input({ couponCode: "C1", total: 100 }));
  await saveSnapshot("u1", input({ total: 200 }));
  const res = await getDb().execute(sql`select count(*)::int as n from order_snapshots`);
  assert.equal((res.rows[0] as { n: number }).n, 1);
  const snap = await getSnapshot("u1", "O1");
  assert.equal(snap!.total, 200);
  assert.equal(snap!.couponCode, "C1");
});

test("getSnapshot is scoped to the user and trims the orderId", async () => {
  await saveSnapshot("u1", input());
  assert.equal(await getSnapshot("u2", "O1"), null);
  assert.ok(await getSnapshot("u1", " O1 "));
});
