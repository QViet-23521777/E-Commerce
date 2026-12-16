import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { promotions } from "../db/schema";
import {
  createPromotion,
  listActivePromotions,
  listPromotions,
} from "../services/promotion.service";

const day = 86_400_000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * day).toISOString();
const make = (code: string, extra: Record<string, unknown> = {}) =>
  createPromotion({
    code,
    title: "T",
    discountType: "fixed",
    discountValue: 1,
    startDate: iso(-1),
    endDate: iso(30),
    ...extra,
  } as any);

before(setupTestDb);
beforeEach(() => resetTables("promotion_redemptions", "promotion_products", "promotions"));
after(teardownTestDb);

test("listPromotions paginates newest first", async () => {
  for (const code of ["A", "B", "C", "D", "E"]) await make(code);
  const r = await listPromotions({ limit: 2, page: 2 });
  assert.deepEqual(r.items.map((p) => p.code), ["C", "B"]);
  assert.deepEqual(r.pagination, { page: 2, limit: 2, total: 5, totalPages: 3 });
  const far = await listPromotions({ limit: 2, page: 9 });
  assert.deepEqual(far.items, []);
  assert.equal(far.pagination.total, 5);
});

test("listPromotions clamps limit and page", async () => {
  await make("A");
  assert.equal((await listPromotions({ limit: 500 })).pagination.limit, 100);
  assert.equal((await listPromotions({ limit: 0 })).pagination.limit, 1);
  assert.equal((await listPromotions({ page: -2 })).pagination.page, 1);
  assert.equal((await listPromotions({ page: 1.5 })).pagination.page, 1);
  const huge = await listPromotions({ page: 1e20 });
  assert.equal(huge.pagination.page, 1e9);
  assert.deepEqual(huge.items, []);
});

test("listPromotions filters by active and seller", async () => {
  await make("S1A", { sellerId: "s1" });
  await make("S1B", { sellerId: "s1" });
  await make("S2", { sellerId: "s2", active: false });
  await make("ADMIN");
  const s1 = await listPromotions({ sellerId: "s1" });
  assert.deepEqual(s1.items.map((p) => p.code).sort(), ["S1A", "S1B"]);
  assert.equal(s1.pagination.total, 2);
  const off = await listPromotions({ active: false });
  assert.deepEqual(off.items.map((p) => p.code), ["S2"]);
  assert.equal(off.pagination.total, 1);
});

test("items carry their productIds", async () => {
  await make("A", { productIds: ["p2", "p1"] });
  await make("B", { productIds: ["p9"] });
  const byCode = Object.fromEntries(
    (await listPromotions({})).items.map((p) => [p.code, p.productIds]),
  );
  assert.deepEqual(byCode, { A: ["p2", "p1"], B: ["p9"] });
});

test("listActivePromotions applies window, active and usage limit", async () => {
  await make("RUN_FAR", { endDate: iso(60) });
  await make("RUN_NEAR", { endDate: iso(5) });
  await make("NOT_YET", { startDate: iso(2), endDate: iso(40) });
  const expired = await make("EXPIRED", { endDate: iso(10) });
  await getDb()
    .update(promotions)
    .set({ startDate: sql`now() - interval '10 days'`, endDate: sql`now() - interval '1 day'` })
    .where(eq(promotions.id, expired.id));
  await make("OFF", { active: false, endDate: iso(20) });
  const used = await make("USED_UP", { usageLimit: 2, endDate: iso(25) });
  await getDb().update(promotions).set({ usedCount: 2 }).where(eq(promotions.id, used.id));
  const left = await make("ONE_LEFT", { usageLimit: 2, endDate: iso(15) });
  await getDb().update(promotions).set({ usedCount: 1 }).where(eq(promotions.id, left.id));

  assert.deepEqual(
    (await listActivePromotions()).map((p) => p.code),
    ["RUN_NEAR", "ONE_LEFT", "RUN_FAR"],
  );
});
