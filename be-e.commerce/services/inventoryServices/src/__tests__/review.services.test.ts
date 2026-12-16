import { INVENTORY_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { isUuid } from "../db/pgErrors";
import { productReviews, products } from "../db/schema";
import { redisService } from "../services/redis.service";
import {
  addReview,
  listReportedReviews,
  listSellerReviews,
  moderateReview,
  replyToReview,
  reportReview,
} from "../services/product.services";
import { makeInventory, makeProduct, makeReview } from "./helpers/fixtures";

before(setupTestDb);
beforeEach(() => resetTables(...INVENTORY_TABLES));
after(teardownTestDb);
after(() => redisService.disconnect());

const productRow = async (id: string) => (await getDb().select().from(products).where(eq(products.id, id)))[0];
const reviewRow = async (id: string) =>
  (await getDb().select().from(productReviews).where(eq(productReviews.id, id)))[0];

test("addReview clamps and recomputes", async () => {
  const p = await makeProduct();
  await makeReview(p.id, { rating: 2 });

  const res: any = await addReview(p.id, { rating: 7.9, author: "  ", text: "  nice  " });
  assert.deepEqual(Object.keys(res), ["rating", "numReviews", "review"]);
  assert.deepEqual(Object.keys(res.review), ["id", "author", "rating", "text", "date"]);
  assert.ok(isUuid(res.review.id));
  assert.equal(res.review.rating, 5);
  assert.equal(res.review.author, "Anonymous");
  assert.equal(res.review.text, "nice");
  assert.equal(res.numReviews, 2);
  assert.equal(res.rating, 3.5);
  const stored = await productRow(p.id);
  assert.equal(stored.numReviews, 2);
  assert.equal(stored.rating, 3.5);

  await assert.rejects(addReview(randomUUID(), { rating: 4 }), { message: "Product does not exists" });
  await assert.rejects(addReview("junk", { rating: 4 }), { message: "Product does not exists" });
});

test("replyToReview requires ownership", async () => {
  const p = await makeProduct();
  const other = await makeProduct();
  await makeInventory(p.id, "s1");
  const r = await makeReview(p.id);
  const foreign = await makeReview(other.id);

  await assert.rejects(replyToReview(p.id, r.id, "hi", "s2"), { message: "FORBIDDEN" });
  await assert.rejects(replyToReview(p.id, r.id, "  ", "s1"), { message: "EMPTY_REPLY" });

  const view: any = await replyToReview(p.id, r.id, " thanks ", "s1");
  assert.equal(view.id, r.id);
  assert.equal(view.reply.body, "thanks");
  assert.equal(view.reply.author, "Shop");
  assert.ok(view.reply.at instanceof Date);

  for (const id of [foreign.id, "0", randomUUID()]) {
    await assert.rejects(replyToReview(p.id, id, "x", "s1"), { message: "REVIEW_NOT_FOUND" });
  }
});

test("moderateReview hides, recomputes and clears reports when unhiding", async () => {
  const p = await makeProduct();
  await makeReview(p.id, { rating: 5 });
  const bad = await makeReview(p.id, { rating: 1, reportedCount: 3 });

  const hidden: any = await moderateReview(p.id, bad.id, true);
  assert.equal(hidden.hidden, true);
  let stored = await productRow(p.id);
  assert.equal(stored.numReviews, 1);
  assert.equal(stored.rating, 5);

  const shown: any = await moderateReview(p.id, bad.id, false);
  assert.equal(shown.hidden, false);
  assert.equal(shown.reportedCount, 0);
  stored = await productRow(p.id);
  assert.equal(stored.numReviews, 2);
  assert.equal(stored.rating, 3);

  await assert.rejects(moderateReview(randomUUID(), bad.id, true), { message: "Product does not exists" });
  await assert.rejects(moderateReview(p.id, "0", true), { message: "REVIEW_NOT_FOUND" });
});

test("concurrent reports all count", async () => {
  const p = await makeProduct();
  const r = await makeReview(p.id);
  await Promise.all([reportReview(p.id, r.id), reportReview(p.id, r.id)]);
  assert.equal((await reviewRow(r.id)).reportedCount, 2);
  assert.deepEqual(await reportReview(p.id, r.id), { reportedCount: 3 });

  await assert.rejects(reportReview(randomUUID(), r.id), { message: "Product does not exists" });
  await assert.rejects(reportReview(p.id, "0"), { message: "REVIEW_NOT_FOUND" });
});

test("seller and reported lists carry review ids", async () => {
  const p = await makeProduct({ imageUrl: "https://x/p.png" });
  await makeInventory(p.id, "s1");
  const older = await makeReview(p.id, { date: new Date("2026-01-01T00:00:00Z"), reportedCount: 1 });
  const newer = await makeReview(p.id, { date: new Date("2026-02-01T00:00:00Z"), reportedCount: 4 });
  const hidden = await makeReview(p.id, { date: new Date("2025-12-01T00:00:00Z"), hidden: true });
  await makeReview(p.id, { date: new Date("2025-11-01T00:00:00Z") });

  const seller: any[] = await listSellerReviews("s1");
  assert.equal(seller.length, 4);
  assert.deepEqual(seller.slice(0, 2).map((r) => r.id), [newer.id, older.id]);
  assert.deepEqual(Object.keys(seller[0]), [
    "productId", "productName", "productImage", "id", "author", "rating", "text", "date", "reply", "hidden", "reportedCount",
  ]);
  assert.ok(!("index" in seller[0]));
  assert.deepEqual(await listSellerReviews("nobody"), []);

  const reported: any[] = await listReportedReviews();
  assert.deepEqual(reported.map((r) => r.id), [newer.id, older.id, hidden.id]);
});
