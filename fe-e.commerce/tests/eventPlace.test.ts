import { test } from "node:test";
import assert from "node:assert/strict";
import { eventPlace } from "../lib/eventPlace.ts";

test("delivery outcomes happen at the buyer's address, not at the hub", () => {
  assert.equal(eventPlace({ type: "delivered", hubName: "Kho Quận 7" }), "Tại địa chỉ người nhận");
  assert.equal(eventPlace({ type: "failed_attempt", hubName: "Kho Quận 7" }), "Tại địa chỉ người nhận");
});

test("out for delivery names the hub the shipper left from", () => {
  assert.equal(eventPlace({ type: "out_for_delivery", hubName: "Kho Quận 7" }), "Shipper rời Kho Quận 7");
  assert.equal(eventPlace({ type: "out_for_delivery", hubName: null }), null);
});

test("hub scans keep the hub name", () => {
  assert.equal(eventPlace({ type: "arrived_hub", hubName: "Kho Quận 7" }), "Kho Quận 7");
  assert.equal(eventPlace({ type: "picked_up", hubName: null }), null);
});
