import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import promotionRoutes from "../routes/promotion.routes";

// A fake secret for tests only; internalAuth reads it per request.
process.env.INTERNAL_SECRET = "test-secret";
const app = new Hono().route("/api/promotions", promotionRoutes);
const headers = {
  "x-internal-secret": "test-secret",
  "x-user-id": "admin-1",
  "x-user-role": "admin",
  "content-type": "application/json",
};
const body = {
  code: "sale",
  title: "T",
  discountType: "percentage",
  discountValue: 10,
  startDate: "2026-01-01",
  endDate: "2027-12-31",
};

before(setupTestDb);
beforeEach(() => resetTables("promotion_redemptions", "promotion_products", "promotions"));
after(teardownTestDb);

test("missing internal secret answers 403", async () => {
  const res = await app.request("/api/promotions/active");
  assert.equal(res.status, 403);
});

test("create then duplicate answers 201 then 409", async () => {
  const post = () =>
    app.request("/api/promotions", { method: "POST", headers, body: JSON.stringify(body) });
  assert.equal((await post()).status, 201);
  const dup = await post();
  assert.equal(dup.status, 409);
  const json = await dup.json();
  assert.equal(json.success, false);
  assert.match(json.message, /duplicate key/);
  assert.doesNotMatch(json.message, /Failed query|insert into/i);
});

test("GET /:promotionId with a bad id answers 404", async () => {
  for (const id of ["not-an-id", "000000000000000000000000"]) {
    const res = await app.request(`/api/promotions/${id}`, { headers });
    assert.equal(res.status, 404);
  }
});

test("GET / keeps the list shape", async () => {
  await app.request("/api/promotions", { method: "POST", headers, body: JSON.stringify(body) });
  const res = await app.request("/api/promotions", { headers });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.deepEqual(Object.keys(json), ["success", "items", "pagination"]);
  assert.equal(json.items.length, 1);
});

test("non-string code or title returns 400", async () => {
  for (const [field, value, message] of [["code", 5, "code is required"], ["title", {}, "title is required"]] as const) {
    const res = await app.request("/api/promotions", {
      method: "POST",
      headers,
      body: JSON.stringify({ ...body, [field]: value }),
    });
    assert.equal(res.status, 400, field);
    assert.ok(((await res.json()) as any).errors.includes(message), field);
  }
});
