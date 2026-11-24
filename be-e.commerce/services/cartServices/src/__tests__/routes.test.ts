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
