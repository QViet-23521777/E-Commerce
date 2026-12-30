import { test } from "node:test";
import assert from "node:assert/strict";
import { toConfirmCount } from "../lib/newOrders.ts";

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
