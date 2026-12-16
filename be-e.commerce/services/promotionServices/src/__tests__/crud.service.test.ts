import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { promotions } from "../db/schema";
import {
  createPromotion,
  deletePromotion,
  getPromotionByCode,
  getPromotionById,
  updatePromotion,
} from "../services/promotion.service";

const base = {
  code: "sale",
  title: "T",
  discountType: "percentage" as const,
  discountValue: 10,
  startDate: "2026-01-01",
  endDate: "2027-12-31",
};
const KEYS = [
  "id", "code", "title", "description", "discountType", "discountValue",
  "minOrderAmount", "maxDiscountAmount", "startDate", "endDate", "active",
  "usageLimit", "usedCount", "usageLimitPerUser", "productIds", "sellerId",
  "createdAt", "updatedAt",
];
// Exact message (a regex would be matched against "Error: Promotion not found").
const NOT_FOUND = { message: "Promotion not found" };
const count = async (table: string) => {
  const res = await getDb().execute(sql.raw(`select count(*)::int as n from ${table}`));
  return (res.rows[0] as { n: number }).n;
};
// Move timestamps 1 s into the past so "updatedAt changed" is not a same-ms race.
const backdate = (id: string) =>
  getDb()
    .update(promotions)
    .set({
      createdAt: sql`now() - interval '1 second'`,
      updatedAt: sql`now() - interval '1 second'`,
    })
    .where(eq(promotions.id, id));

before(setupTestDb);
beforeEach(() => resetTables("promotion_redemptions", "promotion_products", "promotions"));
after(teardownTestDb);

test("createPromotion normalizes code and keeps the response shape", async () => {
  const p = await createPromotion({ ...base, code: " sale ", productIds: ["p2", "p1", "p2"], sellerId: "s1" });
  assert.deepEqual(Object.keys(p), KEYS);
  assert.equal(p.code, "SALE");
  assert.deepEqual(p.productIds, ["p2", "p1"]);
  assert.equal(p.description, "");
  assert.equal(p.minOrderAmount, 0);
  assert.equal(p.maxDiscountAmount, null);
  assert.equal(p.usageLimit, null);
  assert.equal(p.usageLimitPerUser, null);
  assert.equal(p.usedCount, 0);
  assert.equal(p.active, true);
  assert.equal(p.sellerId, "s1");
  assert.ok(p.startDate instanceof Date);
  assert.equal(p.id.length, 36);
});

test("a promotion without productIds or seller is fine", async () => {
  const p = await createPromotion(base);
  assert.deepEqual(p.productIds, []);
  assert.equal(p.sellerId, null);
});

test("money and limits are coerced", async () => {
  const p = await createPromotion({
    ...base,
    minOrderAmount: 1000.6,
    maxDiscountAmount: 1e300,
    usageLimit: 1e10,
    usageLimitPerUser: 1e10,
  });
  assert.equal(p.minOrderAmount, 1001);
  assert.equal(p.maxDiscountAmount, Number.MAX_SAFE_INTEGER);
  assert.equal(p.usageLimit, 2147483647);
  assert.equal(p.usageLimitPerUser, 2147483647);
});

test("duplicate codes are rejected", async () => {
  await createPromotion({ ...base, code: "SALE" });
  await assert.rejects(createPromotion({ ...base, code: " sale " }), /duplicate key/);
  const b = await createPromotion({ ...base, code: "OTHER" });
  await assert.rejects(updatePromotion(b.id, { code: "sale" }), /duplicate key/);
});

test("getPromotionById and getPromotionByCode", async () => {
  const p = await createPromotion(base);
  assert.equal((await getPromotionById(p.id)).code, "SALE");
  assert.equal((await getPromotionByCode(" sale ")).id, p.id);
  for (const id of [randomUUID(), "000000000000000000000000", "x"]) {
    await assert.rejects(getPromotionById(id), NOT_FOUND);
  }
  await assert.rejects(getPromotionByCode("NOPE"), NOT_FOUND);
});

test("updatePromotion ignores protected and unknown fields", async () => {
  const p = await createPromotion({ ...base, sellerId: "s1" });
  await backdate(p.id);
  const u = await updatePromotion(
    p.id,
    { title: " T2 ", usedCount: 99, redemptions: [], sellerId: "evil", foo: 1 } as any,
  );
  assert.equal(u.title, "T2");
  assert.equal(u.usedCount, 0);
  assert.equal(u.sellerId, "s1");
  assert.ok(u.updatedAt.getTime() > u.createdAt.getTime());
});

test("PATCH null for required fields is ignored", async () => {
  const p = await createPromotion(base);
  const u = await updatePromotion(p.id, { active: null, title: null } as any);
  assert.equal(u.active, true);
  assert.equal(u.title, "T");
});

test("database errors never leak SQL", async () => {
  const p = await createPromotion(base);
  await assert.rejects(updatePromotion(p.id, { title: "a\u0000b" }), (err: Error) => {
    assert.ok(!/Failed query|params:/.test(err.message), err.message);
    return true;
  });
});

test("updatePromotion with only productIds works", async () => {
  const p = await createPromotion({ ...base, productIds: ["p1"] });
  await backdate(p.id);
  const u = await updatePromotion(p.id, { productIds: ["p9"] });
  assert.deepEqual(u.productIds, ["p9"]);
  assert.ok(u.updatedAt.getTime() > u.createdAt.getTime());
});

test("update and delete treat a non-uuid id as not found", async () => {
  await assert.rejects(updatePromotion("000000000000000000000000", { title: "x" }), NOT_FOUND);
  await assert.rejects(deletePromotion("x"), NOT_FOUND);
});

test("updatePromotion productIds", async () => {
  const p = await createPromotion({ ...base, productIds: ["p2", "p1"], maxDiscountAmount: 500 });
  assert.deepEqual((await updatePromotion(p.id, { title: "a" })).productIds, ["p2", "p1"]);
  assert.deepEqual((await updatePromotion(p.id, { productIds: ["p3"] })).productIds, ["p3"]);
  assert.deepEqual((await updatePromotion(p.id, { productIds: [] })).productIds, []);
  assert.equal((await updatePromotion(p.id, { maxDiscountAmount: null })).maxDiscountAmount, null);
});

test("updatePromotion keeps the cross-field checks", async () => {
  const p = await createPromotion(base);
  await assert.rejects(
    updatePromotion(p.id, { discountValue: 150, title: "changed" }),
    /percentage discountValue cannot exceed 100/,
  );
  await assert.rejects(
    updatePromotion(p.id, { endDate: "2025-01-01", title: "changed" }),
    /endDate must be after startDate/,
  );
  assert.equal((await getPromotionById(p.id)).title, "T");
});

test("sellers only touch their own promotions", async () => {
  const mine = await createPromotion({ ...base, code: "S1", sellerId: "s1" });
  const admin = await createPromotion({ ...base, code: "ADMIN" });
  await assert.rejects(updatePromotion(mine.id, { title: "x" }, "s2"), NOT_FOUND);
  await assert.rejects(deletePromotion(mine.id, "s2"), NOT_FOUND);
  await assert.rejects(deletePromotion(admin.id, "s1"), NOT_FOUND);
  assert.equal((await updatePromotion(mine.id, { title: "ok" }, "s1")).title, "ok");
  assert.equal((await deletePromotion(mine.id, undefined)).id, mine.id);
});

test("deletePromotion returns the deleted promotion and removes children", async () => {
  const p = await createPromotion({ ...base, productIds: ["p1", "p2"] });
  const d = await deletePromotion(p.id);
  assert.deepEqual(d.productIds, ["p1", "p2"]);
  await assert.rejects(getPromotionById(p.id), NOT_FOUND);
  assert.equal(await count("promotion_products"), 0);
});

test("a code with NUL is not found", async () => {
  await assert.rejects(getPromotionByCode("A\u0000"), { message: "Promotion not found" });
});
