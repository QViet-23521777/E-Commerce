import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { promotions } from "../db/schema";
import { seedPromotions } from "../db/seed";

const day = 86_400_000;
const byCode = async (code: string) =>
  (await getDb().select().from(promotions).where(eq(promotions.code, code)))[0];

before(setupTestDb);
beforeEach(() => resetTables("promotion_redemptions", "promotion_products", "promotions"));
after(teardownTestDb);

test("seeds the three demo codes", async () => {
  assert.equal(await seedPromotions(), 3);
  const frost = await byCode("FROST10");
  assert.equal(frost.discountType, "percentage");
  assert.equal(frost.discountValue, 10);
  assert.equal(frost.maxDiscountAmount, 100000);
  assert.equal(frost.usageLimit, null);
  const welcome = await byCode("WELCOME50K");
  assert.equal(welcome.discountType, "fixed");
  assert.equal(welcome.discountValue, 50000);
  assert.equal(welcome.minOrderAmount, 200000);
  assert.equal(welcome.maxDiscountAmount, null);
  assert.equal(welcome.usageLimit, 1000);
  assert.equal(welcome.usageLimitPerUser, 5);
  const nordic = await byCode("NORDIC25");
  assert.equal(nordic.discountValue, 25);
  assert.equal(nordic.minOrderAmount, 300000);
  assert.equal(nordic.maxDiscountAmount, 300000);
  for (const p of [frost, welcome, nordic]) {
    assert.equal(p.active, true);
    assert.equal(p.sellerId, null);
    assert.ok(Math.abs(p.startDate.getTime() - (Date.now() - 7 * day)) < 60_000);
    assert.ok(Math.abs(p.endDate.getTime() - (Date.now() + 90 * day)) < 60_000);
  }
});

test("seeding twice keeps three rows and resets usedCount", async () => {
  await seedPromotions();
  await getDb()
    .update(promotions)
    .set({ usedCount: 4, active: false, sellerId: "s1" })
    .where(eq(promotions.code, "FROST10"));
  assert.equal(await seedPromotions(), 3);
  const res = await getDb().execute(sql`select count(*)::int as n from promotions`);
  assert.equal((res.rows[0] as { n: number }).n, 3);
  const frost = await byCode("FROST10");
  assert.equal(frost.usedCount, 0);
  assert.equal(frost.active, true);
  assert.equal(frost.sellerId, null);
});
