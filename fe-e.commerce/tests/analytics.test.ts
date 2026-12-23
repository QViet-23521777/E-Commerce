import { test } from "node:test";
import assert from "node:assert/strict";
import { hasValidDate, ordersToTransactions } from "../lib/analytics.ts";
import type { Order } from "../lib/orders.ts";

const order = (o: Record<string, unknown>) => o as unknown as Order;

test("transactions carry a kind and a short id, not an English label", () => {
  const txns = ordersToTransactions([
    order({ orderId: "abcdef1234567", sellerSubtotal: 500, paidAt: "2026-05-02T00:00:00Z", fulfillmentStatus: "delivered" }),
    order({ orderId: "zzzzzzzz99", sellerSubtotal: 300, cancelledAt: "2026-05-03T00:00:00Z", refundedAt: "2026-05-03T00:00:00Z", fulfillmentStatus: "cancelled" }),
  ]);
  assert.deepEqual(
    txns.map((t) => ({ type: t.type, short: t.short, amount: t.amount, status: t.status })),
    [
      { type: "refund", short: "#zzzzzzzz", amount: -300, status: "completed" },
      { type: "payout", short: "#abcdef12", amount: 500, status: "completed" },
    ],
  );
  assert.ok(!("label" in txns[0]));
});

test("a payout that is not delivered yet is pending", () => {
  const [t] = ordersToTransactions([
    order({ orderId: "o1", sellerSubtotal: 10, paidAt: "2026-05-02T00:00:00Z", fulfillmentStatus: "shipped" }),
  ]);
  assert.equal(t.status, "pending");
});

test("an order without a date gives a transaction date that is not valid", () => {
  const [t] = ordersToTransactions([order({ orderId: "o2", sellerSubtotal: 10, fulfillmentStatus: "shipped" })]);
  assert.equal(t.date, "");
  assert.equal(hasValidDate(t.date), false);
  assert.equal(hasValidDate("not a date"), false);
  assert.equal(hasValidDate("2026-05-02T00:00:00Z"), true);
});
