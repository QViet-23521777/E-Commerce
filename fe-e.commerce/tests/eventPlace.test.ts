import { test } from "node:test";
import assert from "node:assert/strict";
import { eventPlace } from "../lib/eventPlace.ts";

test("delivery outcomes happen at the buyer's address, not at the hub", () => {
  const at = { key: "tracking.place.recipientAddress", params: {} };
  assert.deepEqual(eventPlace({ type: "delivered", hubName: "Kho Quận 7" }), at);
  assert.deepEqual(eventPlace({ type: "failed_attempt", hubName: "Kho Quận 7" }), at);
});

test("out for delivery names the hub the shipper left from", () => {
  assert.deepEqual(eventPlace({ type: "out_for_delivery", hubName: "Kho Quận 7" }), {
    key: "tracking.place.shipperLeft",
    params: { hub: "Kho Quận 7" },
  });
  assert.equal(eventPlace({ type: "out_for_delivery", hubName: null }), null);
});

test("hub scans keep the hub name", () => {
  assert.deepEqual(eventPlace({ type: "arrived_hub", hubName: "Kho Quận 7" }), {
    key: "tracking.place.hub",
    params: { hub: "Kho Quận 7" },
  });
  assert.equal(eventPlace({ type: "picked_up", hubName: null }), null);
});
