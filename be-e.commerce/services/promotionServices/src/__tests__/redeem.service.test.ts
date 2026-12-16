import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { promotionRedemptions, promotions } from "../db/schema";
import {
  createPromotion,
  ensurePromotionUsable,
  redeemPromotion,
  validatePromotion,
} from "../services/promotion.service";

const day = 86_400_000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * day).toISOString();
const items = [{ productId: "p1", quantity: 2, unitPrice: 1000 }];
const make = (code: string, extra: Record<string, unknown> = {}) =>
  createPromotion({
    code,
    title: "T",
    discountType: "percentage",
    discountValue: 10,
    startDate: iso(-1),
    endDate: iso(30),
    ...extra,
  } as any);
const usedCount = async (id: string) =>
  (await getDb().select().from(promotions).where(eq(promotions.id, id)))[0].usedCount;
const redemptionsOf = (id: string) =>
  getDb().select().from(promotionRedemptions).where(eq(promotionRedemptions.promotionId, id));

before(setupTestDb);
beforeEach(() => resetTables("promotion_redemptions", "promotion_products", "promotions"));
after(teardownTestDb);

test("validatePromotion prices the cart", async () => {
  const p = await make("SALE", { maxDiscountAmount: 150 });
  const r = await validatePromotion("u1", { code: "sale", items });
  assert.equal(r.promotion.code, "SALE");
  assert.deepEqual(
    { orderSubtotal: r.orderSubtotal, eligibleSubtotal: r.eligibleSubtotal, discountAmount: r.discountAmount, finalAmount: r.finalAmount },
    { orderSubtotal: 2000, eligibleSubtotal: 2000, discountAmount: 150, finalAmount: 1850 },
  );
  assert.equal(await usedCount(p.id), 0);
});

test("validatePromotion keeps every rule message", async () => {
  const check = (code: string, message: string, userId = "u1") =>
    assert.rejects(validatePromotion(userId, { code, items }), { message });

  await check("NOPE", "Promotion not found");
  await make("OFF", { active: false });
  await check("OFF", "Promotion is inactive");
  await make("LATER", { startDate: iso(2), endDate: iso(10) });
  await check("LATER", "Promotion has not started");
  const old = await make("OLD");
  await getDb()
    .update(promotions)
    .set({ startDate: sql`now() - interval '10 days'`, endDate: sql`now() - interval '1 day'` })
    .where(eq(promotions.id, old.id));
  await check("OLD", "Promotion has expired");
  await make("MIN", { minOrderAmount: 5000 });
  await check("MIN", "Order subtotal must be at least 5000");
  await make("ONLYZZ", { productIds: ["zz"] });
  await check("ONLYZZ", "Promotion is not applicable to these items");
  const full = await make("FULL", { usageLimit: 1 });
  await getDb().update(promotions).set({ usedCount: 1 }).where(eq(promotions.id, full.id));
  await check("FULL", "Promotion usage limit reached");
  const per = await make("PER", { usageLimitPerUser: 1 });
  await getDb().insert(promotionRedemptions).values({ promotionId: per.id, userId: "u1", count: 1 });
  await check("PER", "Promotion usage limit reached for this user");
});

test("redeemPromotion increments counters", async () => {
  const p = await make("SALE");
  await redeemPromotion("u1", { code: "sale", items });
  const r = await redeemPromotion("u1", { code: "sale", items });
  assert.equal(r.promotion.usedCount, 2);
  assert.equal(r.discountAmount, 200);
  await redeemPromotion("u2", { code: "sale", items });
  const counts = Object.fromEntries((await redemptionsOf(p.id)).map((x) => [x.userId, x.count]));
  assert.deepEqual(counts, { u1: 2, u2: 1 });
  assert.equal(await usedCount(p.id), 3);
});

test("redeem fails cleanly and writes nothing when not usable", async () => {
  const p = await make("OLD");
  await getDb()
    .update(promotions)
    .set({ startDate: sql`now() - interval '10 days'`, endDate: sql`now() - interval '1 day'` })
    .where(eq(promotions.id, p.id));
  await assert.rejects(redeemPromotion("u1", { code: "old", items }), /expired/);
  assert.equal(await usedCount(p.id), 0);
  assert.equal((await redemptionsOf(p.id)).length, 0);
});

test("concurrent redeems never exceed usageLimit", async () => {
  const p = await make("LIMIT3", { usageLimit: 3 });
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, (_, i) => redeemPromotion(`u${i}`, { code: "LIMIT3", items })),
  );
  const ok = results.filter((r) => r.status === "fulfilled");
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
  assert.equal(ok.length, 3);
  assert.equal(failed.length, 7);
  for (const f of failed) assert.equal(f.reason.message, "Promotion usage limit reached");
  assert.equal(await usedCount(p.id), 3);
  const total = (await redemptionsOf(p.id)).reduce((s, x) => s + x.count, 0);
  assert.equal(total, 3);
});

test("concurrent redeems by one user respect usageLimitPerUser", async () => {
  const p = await make("ONCE", { usageLimitPerUser: 1 });
  const results = await Promise.allSettled(
    Array.from({ length: 5 }, () => redeemPromotion("u1", { code: "ONCE", items })),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const rows = await redemptionsOf(p.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].count, 1);
  assert.equal(await usedCount(p.id), 1);
});

test("validity uses the database clock", async () => {
  const start = new Date("2026-06-01T00:00:00Z");
  const end = new Date("2026-07-01T00:00:00Z");
  const promo: any = {
    active: true, startDate: start, endDate: end, minOrderAmount: 0, usageLimit: null,
    usageLimitPerUser: null, usedCount: 0, productIds: [], discountType: "percentage",
    discountValue: 10, maxDiscountAmount: null,
  };
  assert.throws(() => ensurePromotionUsable(promo, items, 0, new Date(start.getTime() - 1)), {
    message: "Promotion has not started",
  });
  assert.throws(() => ensurePromotionUsable(promo, items, 0, new Date(end.getTime() + 1)), {
    message: "Promotion has expired",
  });
  assert.equal(ensurePromotionUsable(promo, items, 0, new Date("2026-06-15T00:00:00Z")).discountAmount, 200);
});
