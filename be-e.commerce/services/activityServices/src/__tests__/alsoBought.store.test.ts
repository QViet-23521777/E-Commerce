import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getAlsoBought, saveEvents } from "../services/activity.store";
import type { ActivityType, UserActivity } from "../services/redis.service";

const ev = (activity: ActivityType, productId?: string): UserActivity => ({
  activity,
  productId,
  timestamp: 1,
  count: 0,
});
const buys = (userId: string, ...ids: string[]) =>
  saveEvents(userId, ids.map((p) => ev("buy", p)));

before(setupTestDb);
beforeEach(() => resetTables("user_activities"));
after(teardownTestDb);

test("ranks products co-purchased by buyers of the item", async () => {
  await buys("u1", "p1", "p2", "p3");
  await buys("u2", "p1", "p2");
  await buys("u3", "p9");
  assert.deepEqual(await getAlsoBought("p1"), ["p2", "p3"]);
});

test("never returns the item itself, blank ids or non-buy events", async () => {
  await buys("u1", "p1", "p2", "p3");
  await buys("u2", "p1", "p2");
  await saveEvents("u1", [ev("view", "p7"), ev("buy"), ev("buy", "p1")]);
  assert.deepEqual(await getAlsoBought("p1"), ["p2", "p3"]);
});

test("nobody bought it", async () => {
  await buys("u1", "p1", "p2");
  assert.deepEqual(await getAlsoBought("NOPE"), []);
});

test("an id Postgres cannot hold gives no co-purchases, not an error", async () => {
  await buys("u1", "p1", "p2");
  assert.deepEqual(await getAlsoBought("x\u0000y"), []);
  assert.deepEqual(await getAlsoBought("p".repeat(5000)), []);
});

test("ties are ordered by product id", async () => {
  await buys("u1", "p1", "pb", "pa");
  assert.deepEqual(await getAlsoBought("p1"), ["pa", "pb"]);
});

test("one buyer's repeat purchases count once", async () => {
  await buys("u1", "p1", "p3", "p3", "p3");
  await buys("u2", "p1", "p2");
  await buys("u3", "p1", "p2");
  assert.deepEqual(await getAlsoBought("p1"), ["p2", "p3"]);
});

test("limit is clamped to 1..20", async () => {
  const others = Array.from({ length: 25 }, (_, i) => `x${String(i).padStart(2, "0")}`);
  await buys("u1", "p1", ...others);
  assert.equal((await getAlsoBought("p1", 50)).length, 20);
  assert.equal((await getAlsoBought("p1", -3)).length, 3);
  assert.equal((await getAlsoBought("p1", 0)).length, 8);
});
