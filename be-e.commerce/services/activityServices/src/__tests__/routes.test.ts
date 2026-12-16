import { after, before, beforeEach, mock, test } from "node:test";
import { kafkaService } from "../services/kafka.service";
import { flushActivity } from "../services/activity.services";
import { getActivityHistory } from "../services/activity.store";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import activityRoutes from "../routes/activity.routes";
import { redisService } from "../services/redis.service";
import { saveEvents } from "../services/activity.store";
import type { UserActivity } from "../services/redis.service";

const app = new Hono().route("/api/activities", activityRoutes);
const buy = (productId: string): UserActivity => ({
  activity: "buy",
  productId,
  timestamp: 1,
  count: 0,
});

before(setupTestDb);
beforeEach(() => resetTables("user_activities"));
// Importing the routes opens a Redis client; close it or the process never exits.
after(async () => {
  await redisService.disconnect();
  await teardownTestDb();
});

test("GET /history/:userId keeps the response shape", async () => {
  await saveEvents("u1", [buy("p1")]);
  const res = await app.request("/api/activities/history/u1");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.data.length, 1);
  assert.deepEqual(Object.keys(body.data[0]), [
    "_id",
    "userId",
    "activity",
    "productId",
    "keyword",
    "categoryId",
    "createdAt",
    "updatedAt",
  ]);
  assert.equal(typeof body.data[0].createdAt, "string");
  assert.ok(!Number.isNaN(Date.parse(body.data[0].createdAt)));
});

test("GET /history with a negative limit answers 200", async () => {
  await saveEvents("u1", [buy("p1"), buy("p2")]);
  const res = await app.request("/api/activities/history/u1?limit=-5");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).data.length, 2);
});

test("POST rejects ids Postgres cannot store with a 400", async () => {
  const post = (body: unknown) =>
    app.request("/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const bad = [
    { userId: "u1", activity: "view", productId: "a\u0000b" },
    { userId: "u1", activity: "view", productId: "p".repeat(300) },
    { userId: "u1", activity: "view", productId: { a: 1 } },
    { userId: "u\u00001", activity: "view", productId: "p1" },
    { userId: "u1", activity: "search", keyword: "k".repeat(300) },
  ];
  for (const body of bad) {
    const res = await post(body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 60));
    const json = await res.json();
    assert.equal(json.success, false);
    assert.ok(Array.isArray(json.errors));
  }
  const ok = await post({ userId: "u-valid", activity: "view", productId: "p1" });
  assert.equal(ok.status, 200);
  await app.request("/api/activities/queue/u-valid", { method: "DELETE" });
});

test("GET /also-bought/:productId keeps the response shape", async () => {
  await saveEvents("u1", [buy("p1"), buy("p2")]);
  const res = await app.request("/api/activities/also-bought/p1");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true, data: ["p2"] });
});

test("POST activity then flush stores it in history", async () => {
  // flushBatch calls the recommend service and Kafka; without them kafkajs
  // retries for 10 s+, so fake both.
  const pub = mock.method(kafkaService, "publishActivity", async () => {});
  const f = mock.method(globalThis, "fetch", async () => new Response("{}"));
  try {
    const res = await app.request("/api/activities", {
      method: "POST",
      headers: { "content-type": "application/json", "x-user-id": "u-a2" },
      body: JSON.stringify({ userId: "u-a2", activity: "view", productId: "p-a2" }),
    });
    assert.equal(res.status, 200, await res.clone().text());
    await flushActivity("u-a2");
    const rows = await getActivityHistory("u-a2");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].productId, "p-a2");
  } finally {
    pub.mock.restore();
    f.mock.restore();
  }
});

const rename = (from: string, to: string) => getDb().execute(sql.raw(`alter table ${from} rename to ${to}`));
const viewEvent = (userId: string, productId: string) =>
  app.request("/api/activities", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId, activity: "view", productId }),
  });
const storedIds = async (userId: string) => (await getActivityHistory(userId)).map((r) => r.productId).sort();

test("events wait in the queue while the database cannot take them", async () => {
  const pub = mock.method(kafkaService, "publishActivity", async () => {});
  await rename("user_activities", "user_activities_off");
  try {
    await viewEvent("u-down", "p1");
    await viewEvent("u-down", "p2");
    const failed = await app.request("/api/activities/flush/u-down", { method: "POST" });
    assert.equal(failed.status, 500);
    assert.deepEqual(redisService.getQueue("u-down").map((e) => e.productId), ["p1", "p2"]);
  } finally {
    await rename("user_activities_off", "user_activities");
  }
  try {
    await flushActivity("u-down");
    assert.deepEqual(await storedIds("u-down"), ["p1", "p2"]);
    assert.equal(redisService.getQueue("u-down").length, 0);
  } finally {
    redisService.clearQueue("u-down");
    pub.mock.restore();
  }
});

test("an event that triggers a failing flush is still accepted, and a full queue drains by itself", async () => {
  const pub = mock.method(kafkaService, "publishActivity", async () => {});
  const all = Array.from({ length: 20 }, (_, i) => `p${String(i).padStart(2, "0")}`);
  await rename("user_activities", "user_activities_off");
  try {
    for (const id of all) {
      const res = await viewEvent("u-full", id);
      assert.equal(res.status, 200);
      assert.equal((await res.json()).queued, true, id);
    }
    assert.equal((await (await viewEvent("u-full", "too-many")).json()).queued, false);
  } finally {
    await rename("user_activities_off", "user_activities");
  }
  try {
    // Nobody calls flush here, as with the events payment-service sends.
    assert.equal((await (await viewEvent("u-full", "p20")).json()).queued, true);
    await flushActivity("u-full");
    assert.equal((await getActivityHistory("u-full", 50)).length, 21);
  } finally {
    redisService.clearQueue("u-full");
    pub.mock.restore();
  }
});
