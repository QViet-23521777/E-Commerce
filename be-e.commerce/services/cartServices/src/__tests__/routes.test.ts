import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import cartRoutes from "../routes/cart.routes";

const app = new Hono().route("/api/cart", cartRoutes);
const user = { "content-type": "application/json", "x-user-id": "u1" };

before(setupTestDb);
beforeEach(() => resetTables("carts", "order_snapshots"));
after(teardownTestDb);

test("requests without x-user-id answer 401", async () => {
  const res = await app.request("/api/cart");
  assert.equal(res.status, 401);
});

test("PUT then GET /api/cart keeps the response shape", async () => {
  const put = await app.request("/api/cart", {
    method: "PUT",
    headers: user,
    body: JSON.stringify({ items: [{ productId: "p1", qty: 2, price: 10 }], couponCode: " SALE " }),
  });
  assert.equal(put.status, 200);
  const get = await app.request("/api/cart", { headers: user });
  assert.deepEqual(await get.json(), {
    success: true,
    data: {
      items: [{ productId: "p1", name: "", image: "", price: 10, qty: 2 }],
      couponCode: "SALE",
    },
  });
});

test("snapshot POST without body still answers 200 and GET of an unknown order answers 404", async () => {
  const post = await app.request("/api/cart/orders/O1/snapshot", { method: "POST", headers: user });
  assert.equal(post.status, 200);
  assert.deepEqual(await post.json(), { success: true });
  const missing = await app.request("/api/cart/orders/NOPE/snapshot", { headers: user });
  assert.equal(missing.status, 404);
});

const send = (method: string, url: string, body: unknown) =>
  app.request(url, { method, headers: user, body: JSON.stringify(body) });
const snap = { items: [{ productId: "p1", qty: 1, price: 5 }], subtotal: 5, discount: 0, total: 5, method: "wallet" };

test("snapshot round-trips createdAt and couponCode over HTTP", async () => {
  assert.equal((await send("POST", "/api/cart/orders/o1/snapshot", { ...snap, couponCode: "FROST10" })).status, 200);
  const body: any = await (await app.request("/api/cart/orders/o1/snapshot", { headers: user })).json();
  assert.equal(body.data.couponCode, "FROST10");
  assert.match(body.data.createdAt, /^\d{4}-\d{2}-\d{2}T/);
});

test("non-string snapshot couponCode is stored as null", async () => {
  await send("POST", "/api/cart/orders/o2/snapshot", { ...snap, couponCode: 5 });
  const body: any = await (await app.request("/api/cart/orders/o2/snapshot", { headers: user })).json();
  assert.ok(!("couponCode" in body.data), JSON.stringify(body.data));
});

test("rejects NUL in cart items", async () => {
  const res = await send("PUT", "/api/cart", { items: [{ productId: "p1", name: "a\u0000b", qty: 1 }] });
  assert.equal(res.status, 400);
  assert.equal(((await res.json()) as any).message, "Invalid cart item");
});

test("rejects NUL in snapshot orderId and couponCode", async () => {
  const bad = await send("POST", "/api/cart/orders/o%00/snapshot", snap);
  assert.equal(bad.status, 400);
  const coupon = await send("POST", "/api/cart/orders/o3/snapshot", { ...snap, couponCode: "F\u0000" });
  assert.equal(coupon.status, 400);
  assert.equal(((await coupon.json()) as any).message, "Invalid coupon code");
});

test("accepts cart item names longer than 256 characters", async () => {
  const res = await send("PUT", "/api/cart", { items: [{ productId: "p1", name: "x".repeat(400), qty: 1 }] });
  assert.equal(res.status, 200);
});
