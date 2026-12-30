import { test } from "node:test";
import assert from "node:assert/strict";
import { commonActions, filterHubShipments, statusCounts } from "../lib/hubList.ts";
import { shortOrderId } from "../lib/orderCode.ts";

const item = (orderId: string, status: string, nextActions: string[], recipient: string | null = null, address: string | null = null) => ({
  orderId,
  status,
  nextActions,
  recipient,
  address,
});

const list = [
  item("aaaa-1111-0fedb7a2", "created", ["picked_up"], "Người mua A", "1 Lê Lợi, Hồ Chí Minh"),
  item("bbbb-2222-5d24a8fe", "at_hub", ["out_for_delivery"], "Nguyễn Bình", "Biên Hòa"),
  item("cccc-3333-91c03e77", "created", ["picked_up"], null, null),
  item("dddd-4444-33ab1c09", "out_for_delivery", [], "Lê D", "Quận 7"),
];

test("the code on screen finds the parcel, with or without the #", () => {
  const rows = [{ orderId: "86d9d311-e150-40d3-847e-0fedb7a215bd", status: "at_hub" }];
  for (const query of ["#b7a215bd", "B7A215BD"]) assert.equal(filterHubShipments(rows, { query }).length, 1);
  assert.equal(filterHubShipments(rows, { query: "#86d9d311" }).length, 0);
});

test("shortOrderId keeps the last 8 characters", () => {
  assert.equal(shortOrderId("86d9d311-e150-40d3-847e-0fedb7a215bd"), "#b7a215bd");
  assert.equal(shortOrderId("abc"), "#abc");
});

test("statusCounts counts every status plus the total", () => {
  assert.deepEqual(statusCounts(list), { all: 4, created: 2, at_hub: 1, out_for_delivery: 1 });
});

test("filterHubShipments narrows by status and by a search over id, name and address, ignoring accents and case", () => {
  assert.deepEqual(filterHubShipments(list, { status: "created" }).map((s) => s.orderId), ["aaaa-1111-0fedb7a2", "cccc-3333-91c03e77"]);
  assert.deepEqual(filterHubShipments(list, { query: "5D24" }).map((s) => s.orderId), ["bbbb-2222-5d24a8fe"]);
  assert.deepEqual(filterHubShipments(list, { query: "bien hoa" }).map((s) => s.orderId), ["bbbb-2222-5d24a8fe"]);
  assert.deepEqual(filterHubShipments(list, { query: "nguoi mua" }).map((s) => s.orderId), ["aaaa-1111-0fedb7a2"]);
  assert.deepEqual(filterHubShipments(list, { status: "all", query: "  " }).length, 4);
  assert.deepEqual(filterHubShipments(list, { status: "at_hub", query: "lê" }), []);
});

test("commonActions is what every selected parcel can do next", () => {
  assert.deepEqual(commonActions([list[0], list[2]]), ["picked_up"]);
  assert.deepEqual(commonActions([list[0], list[1]]), []);
  assert.deepEqual(commonActions([list[3]]), []);
  assert.deepEqual(commonActions([]), []);
});
