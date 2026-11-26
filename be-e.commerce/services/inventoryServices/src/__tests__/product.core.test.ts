import { INVENTORY_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { isUuid } from "../db/pgErrors";
import { products } from "../db/schema";
import { redisService } from "../services/redis.service";
import {
  createProduct,
  getProductById,
  getProductStats,
  listProductsByStatus,
  setProductStatus,
} from "../services/product.services";
import { makeInventory, makeProduct, makeReview } from "./helpers/fixtures";

before(setupTestDb);
beforeEach(() => resetTables(...INVENTORY_TABLES));
after(teardownTestDb);
after(() => redisService.disconnect());

const OLD_ID = "65f0a1b2c3d4e5f6a7b8c9d0";

test("createProduct normalizes and rounds", async () => {
  const p: any = await createProduct("Điện Thoại", "d", 1000.6, { imageUrl: " https://x/a.png " }, "Electronics", 2.7, 5, 3);
  // NFD does not split "Đ" — kept exactly as the Mongo version did.
  assert.equal(p.normalize, "đien thoai");
  assert.equal(p.price, 1001);
  assert.equal(p.point, 2);
  assert.equal(p.sale, 5);
  assert.equal(p.numPurchases, 3);
  assert.equal(p.imageUrl, "https://x/a.png");
  assert.equal(p.status, "pending");
  assert.deepEqual(p.reviews, []);
  assert.ok(isUuid(p._id));
  assert.ok(!("__v" in p));
  assert.ok(!("track" in p));
  assert.deepEqual(Object.keys(p), [
    "_id", "name", "normalize", "description", "price", "sale", "imageUrl", "type",
    "point", "numPurchases", "status", "rating", "numReviews", "reviews", "createdAt", "updatedAt",
  ]);

  const placeholder: any = await createProduct("Plain", "d", 10, { imageUrl: "not-a-url" }, "Decor");
  assert.match(placeholder.imageUrl, /^https:\/\/placehold\.co\//);
});

test("getProductById shows approved products with public reviews", async () => {
  const p = await makeProduct();
  await makeReview(p.id, { author: "old", date: new Date("2026-01-01T00:00:00Z") });
  await makeReview(p.id, { author: "hidden", hidden: true, date: new Date("2026-01-02T00:00:00Z") });
  await makeReview(p.id, {
    author: "replied",
    date: new Date("2026-01-03T00:00:00Z"),
    replyBody: "thanks",
    replyAuthor: "Shop",
    replyAt: new Date("2026-01-04T00:00:00Z"),
  });

  const view: any = await getProductById(p.id);
  assert.deepEqual(view.reviews.map((r: any) => r.author), ["old", "replied"]);
  assert.deepEqual(Object.keys(view.reviews[0]), ["id", "author", "rating", "text", "date", "reply"]);
  assert.equal(view.reviews[0].reply, null);
  assert.deepEqual(view.reviews[1].reply, { body: "thanks", author: "Shop", at: new Date("2026-01-04T00:00:00Z") });
  assert.ok(isUuid(view.reviews[0].id));

  const pending = await makeProduct({ status: "pending" });
  for (const id of [pending.id, randomUUID(), OLD_ID]) {
    await assert.rejects(getProductById(id), { message: "Product does not exists" });
  }
});

test("setProductStatus", async () => {
  const p = await makeProduct({ status: "pending" });
  const rejected: any = await setProductStatus(p.id, "rejected", "blurry");
  assert.equal(rejected.status, "rejected");
  assert.equal(rejected.rejectionReason, "blurry");

  const approved: any = await setProductStatus(p.id, "approved");
  assert.equal(approved.status, "approved");
  assert.ok(!("rejectionReason" in approved));

  await assert.rejects(setProductStatus(p.id, "bogus"), { message: "INVALID_STATUS" });
  await assert.rejects(setProductStatus("junk", "approved"), { message: "Product does not exists" });
});

test("listProductsByStatus attaches the seller", async () => {
  const older = await makeProduct({ status: "pending" });
  await getDb()
    .update(products)
    .set({ createdAt: sql`now() - interval '1 day'` })
    .where(eq(products.id, older.id));
  const newer = await makeProduct({ status: "pending" });
  await makeInventory(older.id, "s9");
  await makeProduct({ status: "approved" });

  const list: any[] = await listProductsByStatus("pending", 50);
  assert.deepEqual(list.map((p) => p._id), [newer.id, older.id]);
  assert.deepEqual(list.map((p) => p.sellerId), [null, "s9"]);
  const keys = Object.keys(list[0]);
  assert.equal(keys[keys.length - 1], "sellerId");
});

test("getProductStats", async () => {
  await makeProduct({ status: "pending" });
  await makeProduct({ status: "approved" });
  await makeProduct({ status: "approved" });
  await makeProduct({ status: "rejected" });
  assert.deepEqual(await getProductStats(), { total: 4, pending: 1, approved: 2, rejected: 1 });
});
