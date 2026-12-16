import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import categoryRoutes from "../routes/category.routes";
import feedbackRoutes from "../routes/feedback.routes";

const app = new Hono()
  .route("/api/support/categories", categoryRoutes)
  .route("/api/support/feedback", feedbackRoutes);
const admin = { "content-type": "application/json", "x-user-role": "admin" };

before(setupTestDb);
beforeEach(() => resetTables("categories", "feedback"));
after(teardownTestDb);

test("PATCH feedback with an old ObjectId answers 404, not 500", async () => {
  const res = await app.request("/api/support/feedback/65f1a2b3c4d5e6f708192a3b", {
    method: "PATCH",
    headers: admin,
    body: JSON.stringify({ status: "resolved" }),
  });
  assert.equal(res.status, 404);
});

const post = (label: string) =>
  app.request("/api/support/categories", {
    method: "POST",
    headers: admin,
    body: JSON.stringify({ label }),
  });

test("POST twice with the same slug answers 409", async () => {
  assert.equal((await post("Toys")).status, 201);
  const res = await post("toys");
  assert.equal(res.status, 409);
  assert.equal((await res.json()).message, "Slug danh mục đã tồn tại");
});

test("PATCH and DELETE with an old ObjectId answer 404, not 500", async () => {
  const id = "65f1a2b3c4d5e6f708192a3b";
  const patch = await app.request(`/api/support/categories/${id}`, {
    method: "PATCH",
    headers: admin,
    body: JSON.stringify({ label: "X" }),
  });
  const del = await app.request(`/api/support/categories/${id}`, {
    method: "DELETE",
    headers: admin,
  });
  assert.equal(patch.status, 404);
  assert.equal(del.status, 404);
});

test("GET lists categories with the success envelope", async () => {
  await post("Toys");
  const res = await app.request("/api/support/categories");
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.success, true);
  assert.deepEqual(body.data.map((c: { slug: string }) => c.slug), ["toys"]);
});

const json = (method: string, url: string, body: unknown, headers: Record<string, string> = admin) =>
  app.request(url, { method, headers, body: JSON.stringify(body) });

test("rejects a non-integer category order", async () => {
  for (const order of [1.5, 3000000000]) {
    const res = await json("POST", "/api/support/categories", { label: `Toys${order}`, order });
    assert.equal(res.status, 400, `POST order ${order}`);
    assert.equal((await res.json()).message, "order must be an integer");
  }
  const created = await (await post("Books")).json();
  const res = await json("PATCH", `/api/support/categories/${created.data.id}`, { order: 1.5 });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).message, "order must be an integer");
  assert.equal((await json("POST", "/api/support/categories", { label: "Games", order: 7 })).status, 201);
});

test("renaming a category onto an existing slug returns 409", async () => {
  await post("Toys");
  const books = await (await post("Books")).json();
  const res = await json("PATCH", `/api/support/categories/${books.data.id}`, { label: "toys" });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).message, "Slug danh mục đã tồn tại");
});

const user = { "content-type": "application/json", "x-user-id": "u1" };

test("rejects NUL in feedback", async () => {
  const res = await json("POST", "/api/support/feedback", { subject: "Hi", message: "a\u0000b" }, user);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).message, "Invalid feedback");
});

test("accepts feedback text longer than 256 characters", async () => {
  const res = await json("POST", "/api/support/feedback", { subject: "Hi", message: "x".repeat(400) }, user);
  assert.equal(res.status, 201);
});
