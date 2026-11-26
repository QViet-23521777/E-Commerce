import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { clearCart, getCart, mergeCart, replaceCart } from "../services/cart.services";

const EMPTY = { items: [], couponCode: null };

const countCarts = async () => {
  const res = await getDb().execute(sql`select count(*)::int as n from carts`);
  return (res.rows[0] as { n: number }).n;
};

before(setupTestDb);
beforeEach(() => resetTables("carts"));
after(teardownTestDb);

test("getCart returns an empty view for a new user", async () => {
  assert.deepEqual(await getCart("u1"), EMPTY);
});

test("replaceCart stores sanitized items and a trimmed coupon", async () => {
  const view = await replaceCart(
    "u1",
    [
      { productId: "p1", name: "A", price: 1000.7, qty: 2, variant: "red" },
      { productId: "  " },
      { price: 5 },
      null,
    ],
    " SALE ",
  );
  const expected = {
    items: [{ productId: "p1", name: "A", image: "", price: 1000, qty: 2, variant: "red" }],
    couponCode: "SALE",
  };
  assert.deepEqual(view, expected);
  assert.deepEqual(await getCart("u1"), expected);
});

test("items come back in the Mongo key order", async () => {
  await replaceCart(
    "u1",
    [
      {
        sellerId: "s",
        qty: 2,
        productId: "p1",
        price: 1,
        variant: "v",
        name: "A",
        image: "i",
        inventoryId: "inv",
      },
    ],
    null,
  );
  assert.deepEqual(Object.keys((await getCart("u1")).items[0]), [
    "productId",
    "name",
    "image",
    "price",
    "qty",
    "variant",
    "inventoryId",
    "sellerId",
  ]);
});

test("replaceCart coerces bad qty and price", async () => {
  const view = await replaceCart(
    "u1",
    [
      { productId: "p", qty: "abc", price: -5 },
      { productId: "q", qty: 0 },
    ],
    null,
  );
  assert.equal(view.items[0].qty, 1);
  assert.equal(view.items[0].price, 0);
  assert.equal(view.items[1].qty, 1);
});

test("replaceCart with a non-array items clears items", async () => {
  assert.deepEqual(await replaceCart("u1", "x", ""), EMPTY);
});

test("replaceCart twice keeps one row", async () => {
  await replaceCart("u1", [{ productId: "p1", qty: 1 }], "A");
  await replaceCart("u1", [{ productId: "p2", qty: 3 }], "B");
  assert.equal(await countCarts(), 1);
  const view = await getCart("u1");
  assert.deepEqual(view.items.map((i) => [i.productId, i.qty]), [["p2", 3]]);
  assert.equal(view.couponCode, "B");
});

test("clearCart empties items and coupon", async () => {
  await replaceCart("u1", [{ productId: "p1", qty: 1 }], "A");
  assert.deepEqual(await clearCart("u1"), EMPTY);
  assert.deepEqual(await getCart("u1"), EMPTY);
  assert.deepEqual(await clearCart("u-new"), EMPTY);
});

test("mergeCart sums qty by productId and keeps the account coupon", async () => {
  await replaceCart("u1", [{ productId: "p1", name: "A", qty: 2 }], "OLD");
  const view = await mergeCart(
    "u1",
    [
      { productId: "p1", qty: 3, name: "A2" },
      { productId: "p2", qty: 1 },
    ],
    "NEW",
  );
  const p1 = view.items.find((i) => i.productId === "p1");
  assert.equal(p1!.qty, 5);
  assert.equal(p1!.name, "A2");
  assert.ok(view.items.some((i) => i.productId === "p2"));
  assert.equal(view.couponCode, "OLD");
});

test("mergeCart fills an empty coupon slot", async () => {
  const view = await mergeCart("u1", [{ productId: "p1", qty: 1 }], "NEW");
  assert.equal(view.couponCode, "NEW");
});

test("concurrent mergeCart calls do not lose quantities", async () => {
  await Promise.all([
    mergeCart("u1", [{ productId: "p1", qty: 1 }], null),
    mergeCart("u1", [{ productId: "p1", qty: 1 }], null),
  ]);
  assert.equal(await countCarts(), 1);
  const view = await getCart("u1");
  assert.equal(view.items.find((i) => i.productId === "p1")!.qty, 2);
});

test("non-finite qty and price are stored as numbers", async () => {
  await replaceCart("u1", [{ productId: "p1", qty: "1e400", price: "1e400" }, { productId: "p2", price: 1e20 }], null);
  const items = (await getCart("u1")).items;
  assert.equal(items[0].qty, 1);
  assert.equal(items[0].price, 0);
  assert.equal(items[1].price, Number.MAX_SAFE_INTEGER);
});
