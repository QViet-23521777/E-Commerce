import { test } from "node:test";
import assert from "node:assert/strict";
import { orderRef, toConfirmCount } from "../lib/newOrders.ts";

test("toConfirmCount counts only orders waiting for the seller", () => {
  assert.equal(toConfirmCount([]), 0);
  assert.equal(
    toConfirmCount([
      { fulfillmentStatus: "to_confirm" },
      { fulfillmentStatus: "processing" },
      { fulfillmentStatus: "to_confirm" },
      { fulfillmentStatus: "cancelled" },
    ]),
    2,
  );
});

test("orderRef shortens the order id to its last 8 characters", () => {
  assert.equal(orderRef("MS1765350000000abcd"), "#0000abcd");
  assert.equal(orderRef("abc"), "#abc");
});
