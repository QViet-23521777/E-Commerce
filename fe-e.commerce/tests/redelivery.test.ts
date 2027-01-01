import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDay } from "../lib/formatCore.ts";
import { filterHubShipments, statusCounts } from "../lib/hubList.ts";
import { needsHub, slotDays, slotPart } from "../lib/redelivery.ts";

const slot = (day: string, from: string, to: string) => ({
  from: new Date(`${day}T${from}:00+07:00`).toISOString(),
  to: new Date(`${day}T${to}:00+07:00`).toISOString(),
});

test("a slot is named by its hour in Vietnam", () => {
  assert.equal(slotPart(slot("2027-03-10", "08:00", "12:00").from), "morning");
  assert.equal(slotPart(slot("2027-03-10", "13:00", "17:00").from), "afternoon");
  assert.equal(slotPart(slot("2027-03-10", "17:00", "20:00").from), "evening");
});

test("slots are put together by day in Vietnam", () => {
  const a = slot("2026-12-31", "17:00", "20:00");
  const b = slot("2027-01-01", "08:00", "12:00");
  const c = slot("2027-01-01", "13:00", "17:00");
  assert.deepEqual(slotDays([a, b, c]), [[a], [b, c]]);
  assert.deepEqual(slotDays([]), []);
});

test("a day is written without its year, as in Vietnam", () => {
  const from = slot("2026-12-31", "08:00", "12:00").from;
  assert.equal(formatDay(from, "vi-VN"), "31 thg 12");
  assert.equal(formatDay(from, "en-US"), "Dec 31");
});

test("the hub's own group: failed three times and nobody on it", () => {
  const base = { orderId: "a-11111111", nextActions: [], status: "at_hub", attempts: 3, carrier: null, dispatch: null };
  assert.equal(needsHub(base), true);
  assert.equal(needsHub({ ...base, attempts: 2 }), false);
  assert.equal(needsHub({ ...base, attempts: undefined }), false);
  assert.equal(needsHub({ ...base, status: "out_for_delivery" }), false);
  assert.equal(needsHub({ ...base, carrier: { userId: "x" } }), false);
  assert.equal(needsHub({ ...base, dispatch: { id: "x" } }), false);
  const list = [base, { ...base, orderId: "b-22222222", attempts: 1 }];
  assert.deepEqual(statusCounts(list), { all: 2, at_hub: 2, needs_hub: 1 });
  assert.deepEqual(filterHubShipments(list, { status: "needs_hub" }), [base]);
});
