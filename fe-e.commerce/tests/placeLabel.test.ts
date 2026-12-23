import { test } from "node:test";
import assert from "node:assert/strict";
import { hubTypeKey, placeKey } from "../lib/placeLabel.ts";

test("placeKey maps the three stored sentences", () => {
  assert.equal(placeKey("Người bán"), "dispatch.place.seller");
  assert.equal(placeKey("Người nhận"), "dispatch.place.recipient");
  assert.equal(placeKey("Mô phỏng"), "tracking.note.simulated");
});

test("placeKey leaves any other text alone", () => {
  assert.equal(placeKey("Kho Quận 7"), null);
  assert.equal(placeKey(""), null);
  assert.equal(placeKey("toString"), null);
});

test("hubTypeKey knows the four hub types", () => {
  assert.equal(hubTypeKey("customs"), "dispatch.hubType.customs");
  assert.equal(hubTypeKey("pickup"), "dispatch.hubType.pickup");
  assert.equal(hubTypeKey("sorting"), "dispatch.hubType.sorting");
  assert.equal(hubTypeKey("delivery"), "dispatch.hubType.delivery");
  assert.equal(hubTypeKey("x"), null);
  assert.equal(hubTypeKey("toString"), null);
});
