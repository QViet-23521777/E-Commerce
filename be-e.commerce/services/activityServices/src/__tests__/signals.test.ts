import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { userActivities } from "../db/schema";
import { getSignals } from "../services/activity.store";
import { redisService } from "../services/redis.service";
import internalRoutes from "../routes/internal.routes";

process.env.INTERNAL_SECRET = "s3cret";

before(setupTestDb);
beforeEach(() => resetTables("user_activities"));
after(async () => {
  await redisService.disconnect();
  await teardownTestDb();
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
type Row = typeof userActivities.$inferInsert;
const add = (...rows: Partial<Row>[]) =>
  getDb().insert(userActivities).values(rows.map((r) => ({ userId: "u1", activity: "view" as const, ...r })));

const app = new Hono().route("/internal", internalRoutes);
const get = (userId: string, secret?: string) =>
  app.request(`/internal/signals/${userId}`, { headers: secret ? { "x-internal-secret": secret } : {} });

test("repeated events are grouped per activity and product, newest date kept", async () => {
  const last = ago(1);
  await add(
    { productId: "p1", createdAt: ago(5) },
    { productId: "p1", createdAt: last },
    { productId: "p1", createdAt: ago(3) },
    { productId: "p1", activity: "buy", createdAt: ago(2) },
  );
  const s = await getSignals("u1");
  assert.deepEqual(s.items, [
    { activity: "view", productId: "p1", count: 3, lastAt: last.toISOString() },
    { activity: "buy", productId: "p1", count: 1, lastAt: s.items[1].lastAt },
  ]);
  assert.deepEqual(s.purchased, ["p1"]);
});

test("searches are grouped ignoring case and outer spaces", async () => {
  await add({ activity: "search", keyword: "iPhone" }, { activity: "search", keyword: " iphone " });
  const { searches } = await getSignals("u1");
  assert.deepEqual(searches.map((s) => [s.keyword, s.count]), [["iphone", 2]]);
});

test("signals older than 90 days are dropped, but a purchase is remembered", async () => {
  await add(
    { productId: "old", createdAt: ago(91) },
    { activity: "search", keyword: "old", createdAt: ago(91) },
    { productId: "bought", activity: "buy", createdAt: ago(91) },
    { productId: "recent", createdAt: ago(89) },
  );
  const s = await getSignals("u1");
  assert.deepEqual(s.items.map((i) => i.productId), ["recent"]);
  assert.deepEqual(s.searches, []);
  assert.deepEqual(s.purchased, ["bought"]);
});

test("at most 200 items, newest first", async () => {
  await add(...Array.from({ length: 201 }, (_, i) => ({ productId: `p${i}`, createdAt: new Date(Date.now() - i * 60_000) })));
  const { items } = await getSignals("u1");
  assert.equal(items.length, 200);
  assert.equal(items[0].productId, "p0");
  assert.ok(!items.some((i) => i.productId === "p200"));
});

test("only this user's activity, and nothing for an id Postgres cannot hold", async () => {
  await add({ productId: "mine" }, { userId: "u2", productId: "theirs", activity: "buy" });
  const s = await getSignals("u1");
  assert.deepEqual(s.items.map((i) => i.productId), ["mine"]);
  assert.deepEqual(s.purchased, []);
  assert.deepEqual(await getSignals("x\u0000y"), { items: [], searches: [], purchased: [] });
});

test("the route needs the internal secret", async () => {
  assert.equal((await get("u1")).status, 401);
  assert.equal((await get("u1", "wrong")).status, 401);
  const ok = await get("u1", "s3cret");
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { items: [], searches: [], purchased: [] });
});

test("a purchase still waiting in the queue is already reported as purchased", async () => {
  await add({ productId: "saved", activity: "buy" });
  for (const [activity, productId] of [["buy", "queued"], ["buy", "saved"], ["view", "seen"]] as const)
    redisService.addToQueue("u1", { activity, productId, timestamp: 1, count: 0 });
  try {
    const body = await (await get("u1", "s3cret")).json();
    assert.deepEqual(body.purchased.sort(), ["queued", "saved"]);
    assert.equal(redisService.getQueue("u1").length, 3, "reading must not flush the queue");
  } finally {
    redisService.clearQueue("u1");
  }
});
