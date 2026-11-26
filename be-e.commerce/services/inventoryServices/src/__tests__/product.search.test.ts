import { INVENTORY_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { redisService } from "../services/redis.service";
import {
  findProduct,
  normalizeQuery,
  searchProductsAdvanced,
  trackRecommendation,
  trackingWithoutData,
} from "../services/product.services";
import { makeInventory, makeProduct } from "./helpers/fixtures";

before(setupTestDb);
beforeEach(() => resetTables(...INVENTORY_TABLES));
after(teardownTestDb);
after(() => redisService.disconnect());

/** An approved product a shop carries, with a normalized name. */
const owned = async (name: string, over: Parameters<typeof makeProduct>[0] = {}, quantity = 10) => {
  const p = await makeProduct({ name, normalize: normalizeQuery(name), ...over });
  await makeInventory(p.id, "s1", quantity);
  return p;
};

test("search matches literal text without regex", async () => {
  const sale = await owned("Sale 50% off");
  const cup = await owned("a_b cup");
  await owned("Plain");
  await owned("aXb mug");
  const phone = await owned("Điện thoại");

  const ids = async (q: string) => ((await searchProductsAdvanced({ q })).items as any[]).map((i) => i._id);
  assert.deepEqual(await ids("50%"), [sale.id]);
  assert.deepEqual(await ids("a_b"), [cup.id]);
  assert.equal((await searchProductsAdvanced({ q: ".*" })).total, 0);
  await searchProductsAdvanced({ q: "(" });
  assert.deepEqual(await ids("ĐIỆN"), [phone.id]);
  assert.equal((await searchProductsAdvanced({ q: "ab\u0000" })).total, 0);
});

test("search filters, sorts and paginates", async () => {
  await owned("Cheap tv", { type: "Electronics", price: 100, rating: 4, sale: 10 });
  await owned("Mid tv", { type: "Electronics", price: 500, rating: 2 });
  await owned("Dear tv", { type: "Electronics", price: 900, rating: 5, sale: 5 });
  await owned("Sofa", { type: "Decor", price: 300 });
  await owned("Gone tv", { type: "Electronics", price: 200 }, 0);

  const names = (r: any) => r.items.map((i: any) => i.name);
  assert.deepEqual(names(await searchProductsAdvanced({ type: "Decor" })), ["Sofa"]);
  assert.deepEqual(
    names(await searchProductsAdvanced({ type: "Electronics", minPrice: 150, maxPrice: 600, sort: "price_asc" })),
    ["Gone tv", "Mid tv"],
  );
  assert.deepEqual(names(await searchProductsAdvanced({ minRating: 4, sort: "price_asc" })), ["Cheap tv", "Dear tv"]);
  assert.deepEqual(names(await searchProductsAdvanced({ onSale: true, sort: "price_asc" })), ["Cheap tv", "Dear tv"]);
  assert.ok(!names(await searchProductsAdvanced({ inStock: true })).includes("Gone tv"));
  assert.deepEqual(
    names(await searchProductsAdvanced({ type: "Electronics", sort: "price_desc" })),
    ["Dear tv", "Mid tv", "Gone tv", "Cheap tv"],
  );

  const page2: any = await searchProductsAdvanced({ sort: "price_asc", page: 2, limit: 2 });
  assert.deepEqual(
    { total: page2.total, totalPages: page2.totalPages, page: page2.page, limit: page2.limit },
    { total: 5, totalPages: 3, page: 2, limit: 2 },
  );
  assert.deepEqual(names(page2), ["Sofa", "Mid tv"]);
  assert.equal((await searchProductsAdvanced({ limit: 100 })).limit, 48);
  assert.equal(typeof (page2.items[0] as any).track, "number");
});

test("findProduct pages by track then id", async () => {
  for (let i = 0; i < 5; i++) await owned(`same score ${i}`, { price: 100 });
  const seen: any[] = [];
  let cursor: any = null;
  for (let page = 0; page < 4; page++) {
    const res: any = await findProduct("same score", 2, cursor?.lastTrack, cursor?.lastId);
    seen.push(...res.items);
    if (!res.nextCursor || res.items.length < 2) break;
    cursor = res.nextCursor;
  }
  assert.equal(seen.length, 5);
  assert.equal(new Set(seen.map((i) => i._id)).size, 5);
  assert.equal(typeof seen[0].track, "number");
  const junk: any = await findProduct("same score", 2, 100, "garbage");
  assert.equal(junk.items.length, 2);
});

test("trackRecommendation fills the user recommend list", async (t) => {
  try {
    await redisService.ping();
  } catch {
    t.skip("redis is not running");
    return;
  }
  await owned("Phone A", { type: "Electronics", numPurchases: 9 });
  await owned("Phone B", { type: "Electronics", numPurchases: 3 });
  const userId = `test-${randomUUID()}`;
  const res: any = await trackRecommendation({ userId, events: [{ activity: "buy" }] });
  assert.ok(res.items.length > 0);
  assert.ok(res.items.every((i: any) => typeof i.track === "number"));
  const stored: any = await redisService.getRecommendation(userId);
  assert.deepEqual(stored.productId, res.items.map((i: any) => i._id));
});

test("trackingWithoutData returns the merged list", async () => {
  await owned("A", { numPurchases: 5, point: 1, sale: 1 });
  await owned("B", { numPurchases: 1, point: 5, sale: 2 });
  await owned("C", { numPurchases: 2, point: 2, sale: 9 });
  const res: any = await trackingWithoutData();
  assert.equal(res.total, res.items.length);
  assert.equal(Object.keys(res.cursors).length, 6);
  assert.equal(new Set(res.items.map((i: any) => i._id)).size, res.items.length);
  for (let i = 1; i < res.items.length; i++) assert.ok(res.items[i - 1].track >= res.items[i].track);
});
