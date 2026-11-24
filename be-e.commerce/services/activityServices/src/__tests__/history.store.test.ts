import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { userActivities } from "../db/schema";
import { clampLimit, getActivityHistory, saveEvents } from "../services/activity.store";
import type { UserActivity } from "../services/redis.service";

const view = (productId: string): UserActivity => ({
  activity: "view",
  productId,
  timestamp: 1,
  count: 0,
});

const count = async () => {
  const res = await getDb().execute(sql`select count(*)::int as n from user_activities`);
  return (res.rows[0] as { n: number }).n;
};

before(setupTestDb);
beforeEach(() => resetTables("user_activities"));
after(teardownTestDb);

test("saveEvents with no events writes nothing", async () => {
  assert.equal(await saveEvents("u1", []), 0);
  assert.equal(await count(), 0);
});

test("history keeps the Mongo shape", async () => {
  const ev: UserActivity = { activity: "view", productId: "p1", timestamp: 1, count: 0 };
  assert.equal(await saveEvents("u1", [ev]), 1);
  const [row] = await getActivityHistory("u1");
  assert.deepEqual(Object.keys(row), [
    "_id",
    "userId",
    "activity",
    "productId",
    "keyword",
    "categoryId",
    "createdAt",
    "updatedAt",
  ]);
  assert.equal(row.userId, "u1");
  assert.equal(row.activity, "view");
  assert.equal(row.productId, "p1");
  assert.equal(row.keyword, null);
  assert.equal(row.categoryId, null);
  assert.ok(row.createdAt instanceof Date);
  assert.equal(row._id.length, 36);
});

test("non-empty metadata is returned after categoryId", async () => {
  await getDb()
    .insert(userActivities)
    .values({ userId: "u1", activity: "view", metadata: { src: "x" } });
  const [row] = await getActivityHistory("u1");
  assert.deepEqual(Object.keys(row).slice(5, 7), ["categoryId", "metadata"]);
  assert.deepEqual(row.metadata, { src: "x" });
});

test("search events store a keyword and no product", async () => {
  const ev: UserActivity = { activity: "search", keyword: "phone", timestamp: 1, count: 0 };
  await saveEvents("u1", [ev]);
  const [row] = await getActivityHistory("u1");
  assert.equal(row.productId, null);
  assert.equal(row.keyword, "phone");
});

test("newest first even inside one flush", async () => {
  await saveEvents("u1", [view("p1"), view("p2"), view("p3")]);
  assert.deepEqual(
    (await getActivityHistory("u1")).map((r) => r.productId),
    ["p3", "p2", "p1"],
  );
  await saveEvents("u1", [view("p4")]);
  assert.equal((await getActivityHistory("u1"))[0].productId, "p4");
});

test("history is scoped to the user and limited", async () => {
  await saveEvents("u1", ["a", "b", "c", "d", "e"].map(view));
  await saveEvents("u2", [view("z")]);
  assert.equal((await getActivityHistory("u1", 2)).length, 2);
  assert.equal((await getActivityHistory("u2")).length, 1);
});

test("history for an id Postgres cannot hold is empty, not an error", async () => {
  assert.deepEqual(await getActivityHistory("x\u0000y"), []);
  assert.deepEqual(await getActivityHistory("u".repeat(5000)), []);
});

test("clampLimit handles odd input", () => {
  assert.equal(clampLimit(-5, 20, 1000), 5);
  assert.equal(clampLimit(0, 20, 1000), 20);
  assert.equal(clampLimit(2.7, 20, 1000), 2);
  assert.equal(clampLimit("abc", 20, 1000), 20);
  assert.equal(clampLimit(Infinity, 20, 1000), 1000);
  assert.equal(clampLimit(99999, 20, 1000), 1000);
});
