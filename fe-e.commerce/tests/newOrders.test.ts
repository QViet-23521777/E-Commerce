import { test } from "node:test";
import assert from "node:assert/strict";
import { newOrderText, toConfirmCount } from "../lib/newOrders.ts";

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

test("newOrderText names the order and its amount", () => {
  assert.equal(
    newOrderText({ orderId: "MS1765350000000abcd", amount: 60000 }),
    "Đơn mới #0000abcd · 60.000 ₫",
  );
  assert.equal(newOrderText({ orderId: "abc", amount: 0 }), "Đơn mới #abc");
});
