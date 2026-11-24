import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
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

test("GET /also-bought/:productId keeps the response shape", async () => {
  await saveEvents("u1", [buy("p1"), buy("p2")]);
  const res = await app.request("/api/activities/also-bought/p1");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true, data: ["p2"] });
});
