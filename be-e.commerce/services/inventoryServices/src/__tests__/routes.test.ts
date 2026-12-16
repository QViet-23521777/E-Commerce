import { INVENTORY_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { redisService } from "../services/redis.service";
import inventoryRoutes from "../routes/inventory.route";
import productRoutes from "../routes/product.route";
import { normalizeQuery } from "../services/product.services";
import { makeInventory, makeProduct, makeReview } from "./helpers/fixtures";

before(setupTestDb);
beforeEach(() => resetTables(...INVENTORY_TABLES));
after(teardownTestDb);
after(() => redisService.disconnect());

const app = new Hono();
app.route("/api/products", productRoutes);
app.route("/api/inventory", inventoryRoutes);

const post = (url: string, body: unknown) =>
  app.request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const json = async (res: Response): Promise<any> => res.json();

test("GET /api/products/:id keeps the shape and review ids", async () => {
  const p = await makeProduct();
  const r = await makeReview(p.id);
  const res = await app.request(`/api/products/${p.id}`);
  assert.equal(res.status, 200);
  const body = await json(res);
  assert.equal(body.data._id, p.id);
  assert.ok(!("__v" in body.data));
  assert.deepEqual(Object.keys(body.data.reviews[0]), ["id", "author", "rating", "text", "date", "reply"]);
  assert.equal(body.data.reviews[0].id, r.id);
});

test("a new product starts with no sales and no points, whatever the seller sends", async () => {
  const form = new FormData();
  const fields = { name: "Cup", description: "d", price: "1000", type: "Decor", sale: "5", numPurchases: "99999", point: "99999" };
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const res = await app.request("/api/products", { method: "POST", body: form });
  assert.equal(res.status, 201);
  const { data } = await json(res);
  assert.equal(data.sale, 5);
  assert.equal(data.numPurchases, 0);
  assert.equal(data.point, 0);
});

test("review report addresses reviews by id", async () => {
  const p = await makeProduct();
  const r = await makeReview(p.id);
  const ok = await post(`/api/products/${p.id}/reviews/${r.id}/report`, {});
  assert.equal(ok.status, 200);
  assert.deepEqual((await json(ok)).data, { reportedCount: 1 });
  const missing = await post(`/api/products/${p.id}/reviews/0/report`, {});
  assert.equal(missing.status, 404);
});

test("inventory routes answer 400/404/409 instead of 500", async () => {
  const p = await makeProduct();
  const inv = await makeInventory(p.id, "s1", 1);

  const short = await post("/api/inventory/buy/batch", { items: [{ inventoryId: inv.id, quantity: 5 }] });
  assert.equal(short.status, 400);
  const negative = await post(`/api/inventory/${inv.id}/buy`, { quantity: -1 });
  assert.equal(negative.status, 400);
  assert.equal((await json(negative)).message, "Invalid quantity");

  const notFound = await app.request("/api/inventory/not-an-id");
  assert.equal(notFound.status, 404);

  const dup = await post("/api/inventory", { name: "again", productId: p.id, quantity: 2, sellerId: "s1" });
  assert.equal(dup.status, 409);

  const other = await makeProduct();
  const noSeller = await post("/api/inventory", { name: "x", productId: other.id, quantity: 2 });
  assert.equal(noSeller.status, 400);
});

test("rejects NUL and non-string review text", async () => {
  const p = await makeProduct();
  for (const text of ["a\u0000", 5]) {
    const res = await post(`/api/products/${p.id}/reviews`, { rating: 4, text });
    assert.equal(res.status, 400, `text ${JSON.stringify(text)}`);
  }
});

test("accepts review text longer than 256 characters", async () => {
  const p = await makeProduct();
  const res = await post(`/api/products/${p.id}/reviews`, { rating: 4, text: "x".repeat(400) });
  assert.equal(res.status, 201);
});

test("search with NUL returns no items", async () => {
  const p = await makeProduct({ name: "ab cup", normalize: normalizeQuery("ab cup") });
  await makeInventory(p.id);
  const res = await app.request("/api/products/search?q=ab%00");
  assert.equal(res.status, 200);
  assert.deepEqual((await json(res)).items, []);
});

test("null items are rejected with 400", async () => {
  for (const url of ["/api/inventory/restore/batch", "/api/inventory/buy/batch", "/api/inventory/check"]) {
    const res = await post(url, { items: [null] });
    assert.equal(res.status, 400, url);
    assert.equal((await json(res)).message, "Mỗi item phải có inventoryId và quantity", url);
  }
});
