import { test } from "node:test";
import assert from "node:assert/strict";
import { pointsForPrice } from "../lib/points.ts";

test("one point per 1.000₫, rounded down like payment-service does", () => {
  assert.equal(pointsForPrice(250_000), 250);
  assert.equal(pointsForPrice(1_999), 1);
  assert.equal(pointsForPrice(999), 0);
});

test("a missing or broken price earns nothing", () => {
  assert.equal(pointsForPrice(0), 0);
  assert.equal(pointsForPrice(NaN), 0);
});
