import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_ORDER_SORT, ORDER_SORT_KEYS, filterShopOrders, sortShopOrders } from "../lib/shopOrderSort.ts";

const rows = [
  { id: "b200", customer: "Lan", items: [{ name: "Ấm trà" }], total: 300, status: "shipped" },
  { id: "a100", customer: "Minh", items: [{ name: "Cốc sứ" }, { name: "Đĩa" }], total: 100, status: "to_confirm" },
  { id: "c300", customer: "An", items: [{ name: "Bình" }], total: 200, status: "cancelled" },
];
const ids = (list: { id: string }[]) => list.map((r) => r.id);

test("the default sort is newest and is one of the keys", () => {
  assert.equal(DEFAULT_ORDER_SORT, "newest");
  assert.ok(ORDER_SORT_KEYS.includes(DEFAULT_ORDER_SORT));
});

test("newest and oldest order by id", () => {
  assert.deepEqual(ids(sortShopOrders(rows, "newest")), ["c300", "b200", "a100"]);
  assert.deepEqual(ids(sortShopOrders(rows, "oldest")), ["a100", "b200", "c300"]);
});

test("totalDesc and totalAsc order by total", () => {
  assert.deepEqual(sortShopOrders(rows, "totalDesc").map((r) => r.total), [300, 200, 100]);
  assert.deepEqual(sortShopOrders(rows, "totalAsc").map((r) => r.total), [100, 200, 300]);
});

test("sorting does not change the input list", () => {
  const copy = rows.map((r) => ({ ...r }));
  sortShopOrders(rows, "totalDesc");
  assert.deepEqual(rows, copy);
});

test("an unknown key keeps the order it was given", () => {
  assert.deepEqual(ids(sortShopOrders(rows, "Newest first" as never)), ids(rows));
});

test("the tab keeps only that status; all keeps everything", () => {
  assert.deepEqual(ids(filterShopOrders(rows, "shipped", "")), ["b200"]);
  assert.deepEqual(ids(filterShopOrders(rows, "all", "")), ids(rows));
});

test("search matches the id, the buyer and the item names, ignoring case", () => {
  assert.deepEqual(ids(filterShopOrders(rows, "all", "A100")), ["a100"]);
  assert.deepEqual(ids(filterShopOrders(rows, "all", "#a100 ")), ["a100"]);
  assert.deepEqual(ids(filterShopOrders(rows, "all", "lan")), ["b200"]);
  assert.deepEqual(ids(filterShopOrders(rows, "all", "đĩa")), ["a100"]);
});

test("search never matches the translated status text", () => {
  assert.deepEqual(filterShopOrders(rows, "all", "Shipped"), []);
  assert.deepEqual(filterShopOrders(rows, "all", "Đang giao"), []);
  assert.deepEqual(filterShopOrders(rows, "all", "to_confirm"), []);
});

test("tab and search combine", () => {
  assert.deepEqual(ids(filterShopOrders(rows, "cancelled", "lan")), []);
  assert.deepEqual(ids(filterShopOrders(rows, "cancelled", "an")), ["c300"]);
});
