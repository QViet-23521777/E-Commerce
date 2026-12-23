import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SORT, SORT_KEYS, sortShopProducts } from "../lib/shopProductSort.ts";

const rows = [
  { name: "Cốc", price: 300, stock: 5 },
  { name: "Ấm", price: 100, stock: 20 },
  { name: "Bình", price: 200, stock: 0 },
];
const names = (list: { name: string }[]) => list.map((r) => r.name);

test("the default sort is name ascending and is one of the keys", () => {
  assert.equal(DEFAULT_SORT, "nameAsc");
  assert.ok(SORT_KEYS.includes(DEFAULT_SORT));
});

test("nameAsc and nameDesc order by name", () => {
  assert.deepEqual(names(sortShopProducts(rows, "nameAsc")), ["Ấm", "Bình", "Cốc"]);
  assert.deepEqual(names(sortShopProducts(rows, "nameDesc")), ["Cốc", "Bình", "Ấm"]);
});

test("priceAsc and priceDesc order by price", () => {
  assert.deepEqual(sortShopProducts(rows, "priceAsc").map((r) => r.price), [100, 200, 300]);
  assert.deepEqual(sortShopProducts(rows, "priceDesc").map((r) => r.price), [300, 200, 100]);
});

test("stockAsc orders by stock, lowest first", () => {
  assert.deepEqual(sortShopProducts(rows, "stockAsc").map((r) => r.stock), [0, 5, 20]);
});

test("the input list is not changed", () => {
  const copy = rows.map((r) => ({ ...r }));
  sortShopProducts(rows, "priceDesc");
  assert.deepEqual(rows, copy);
});

test("an unknown key keeps the order it was given", () => {
  assert.deepEqual(names(sortShopProducts(rows, "Name A–Z" as never)), names(rows));
});
