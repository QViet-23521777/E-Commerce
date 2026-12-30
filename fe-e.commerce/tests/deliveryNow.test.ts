import { test } from "node:test";
import assert from "node:assert/strict";
import { deliveryNow } from "../lib/deliveryNow.ts";

const NOW = Date.parse("2026-12-30T08:00:00Z");
const ago = (sec: number) => ({ at: new Date(NOW - sec * 1000).toISOString() });
const out = (heading: boolean | undefined, lastLocation: { at: string } | null) => ({ status: "out_for_delivery", heading, lastLocation });

test("only an order out for delivery has something to say", () => {
  assert.equal(deliveryNow({ status: "at_hub", heading: false, lastLocation: null }, null, NOW), null);
  assert.equal(deliveryNow({ status: "delivered", heading: true, lastLocation: ago(1) }, null, NOW), null);
});

test("a buyer whose turn has not come is only told it is being delivered", () => {
  assert.deepEqual(deliveryNow(out(false, null), null, NOW), { key: "waiting" });
  assert.deepEqual(deliveryNow(out(undefined, null), null, NOW), { key: "waiting" });
});

test("on the way: without a position, with one, with the minutes", () => {
  assert.deepEqual(deliveryNow(out(true, null), { durationS: 600 }, NOW), { key: "coming" });
  assert.deepEqual(deliveryNow(out(true, ago(5)), null, NOW), { key: "coming" });
  assert.deepEqual(deliveryNow(out(undefined, ago(5)), null, NOW), { key: "coming" });
  assert.deepEqual(deliveryNow(out(true, ago(5)), { durationS: 700 }, NOW), { key: "comingIn", minutes: 12 });
  assert.deepEqual(deliveryNow(out(true, ago(5)), { durationS: 10 }, NOW), { key: "comingIn", minutes: 1 });
});

test("a position over two minutes old is shown with its time", () => {
  assert.equal(deliveryNow(out(true, ago(120)), { durationS: 600 }, NOW)?.key, "comingIn");
  assert.deepEqual(deliveryNow(out(true, ago(121)), { durationS: 600 }, NOW), { key: "comingSince", ...ago(121) });
});
