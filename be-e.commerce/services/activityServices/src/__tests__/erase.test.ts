import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { getActivityHistory, saveEvents } from "../services/activity.store";
import { redisService } from "../services/redis.service";
import internalRoutes from "../routes/internal.routes";

process.env.INTERNAL_SECRET = "s3cret";

before(setupTestDb);
beforeEach(() => resetTables("user_activities"));
after(async () => {
  await redisService.disconnect();
  await teardownTestDb();
});

const app = new Hono().route("/internal", internalRoutes);
const erase = (userId: string, secret?: string) =>
  app.request(`/internal/users/${encodeURIComponent(userId)}`, {
    method: "DELETE",
    headers: secret ? { "x-internal-secret": secret } : {},
  });
const event = { activity: "view" as const, productId: "p1", timestamp: 1, count: 0 };

test("erasing a user removes the stored, cached and queued history of that user only", async () => {
  for (const id of ["gone", "stays"]) {
    await saveEvents(id, [event, { ...event, activity: "buy" }]);
    await redisService.addRecentView(id, "p1");
    redisService.addToQueue(id, event);
  }
  const res = await erase("gone", "s3cret");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { success: true, erased: 2 });

  const left = async (id: string) => [
    (await getActivityHistory(id)).length,
    (await redisService.getFullHistory(id)).length > 0,
    (await redisService.getActivityCount(id, "view", "p1")) > 0,
    redisService.getQueue(id).length,
  ];
  assert.deepEqual(await left("gone"), [0, false, false, 0]);
  assert.deepEqual(await left("stays"), [2, true, true, 1]);
  assert.equal((await erase("gone", "s3cret")).status, 200, "a second call is fine");
});

test("a wildcard in the id erases nobody else", async () => {
  await redisService.addRecentView("victim", "p1");
  assert.equal((await erase("*", "s3cret")).status, 200);
  assert.ok((await redisService.getActivityCount("victim", "view", "p1")) > 0);
});

test("only another service may erase", async () => {
  await saveEvents("u1", [event]);
  assert.equal((await erase("u1")).status, 401);
  assert.equal((await erase("u1", "wrong")).status, 401);
  assert.equal((await getActivityHistory("u1")).length, 1);
});
