import { test } from "node:test";
import assert from "node:assert/strict";
import { canDispatchTogether, changedFields, chunk, clock, groupParcels, parcelActions, remainingMs } from "../lib/dispatchView.ts";

test("remainingMs counts on the server's clock and never goes below zero", () => {
  const expires = "2026-12-16T10:05:00.000Z";
  const server = "2026-12-16T10:00:00.000Z";
  assert.equal(remainingMs(expires, server, 0), 300_000);
  assert.equal(remainingMs(expires, server, 60_000), 240_000);
  assert.equal(remainingMs(expires, server, 400_000), 0);
});

test("a phone whose clock is 7 minutes off still shows the right time left", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-16T10:07:00.000Z") });
  assert.equal(remainingMs("2026-12-16T10:02:00.000Z", "2026-12-16T10:00:00.000Z", 30_000), 90_000);
});

test("clock shows minutes and two-digit seconds, rounding up so 0:00 means over", () => {
  assert.deepEqual([clock(107_000), clock(59_001), clock(1), clock(0), clock(300_000)], ["1:47", "1:00", "0:01", "0:00", "5:00"]);
});

test("parcels go together only when all can be dispatched and share the next stop", () => {
  const p = (to: string, dispatchable = true) => ({ dispatchable, nextLeg: { from: "A", to } });
  assert.equal(canDispatchTogether([p("B"), p("B")]), true);
  assert.equal(canDispatchTogether([p("B"), p("C")]), false);
  assert.equal(canDispatchTogether([p("B"), p("B", false)]), false);
  assert.equal(canDispatchTogether([]), false);
  assert.equal(canDispatchTogether([{ dispatchable: true, nextLeg: null }]), false);
});

test("chunk splits long handovers", () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
});

test("a parcel offers dispatch, handover or a plain scan, never two ways to leave", () => {
  const p = (over: object) => ({ nextActions: ["departed_hub"], nextLeg: { from: "A", to: "B", mode: "road" }, carrier: null, dispatch: null, dispatchable: false, ...over });
  assert.deepEqual(parcelActions(p({ dispatchable: true })), { dispatch: true, handOver: false, scans: [] });
  assert.deepEqual(parcelActions(p({ carrier: { userId: "a" }, dispatch: { status: "accepted" } })), { dispatch: false, handOver: true, scans: [] });
  assert.deepEqual(parcelActions(p({ dispatch: { status: "offering" } })), { dispatch: false, handOver: false, scans: [] });
  assert.deepEqual(parcelActions(p({ nextLeg: { from: "A", to: "B", mode: "air" } })), { dispatch: false, handOver: false, scans: ["departed_hub"] });
  assert.deepEqual(parcelActions(p({ nextActions: ["arrived_hub"], carrier: { userId: "a" } })), { dispatch: false, handOver: false, scans: ["arrived_hub"] });
  assert.deepEqual(parcelActions(p({ nextActions: ["delivered", "failed_attempt"], nextLeg: null })).scans, ["delivered", "failed_attempt"]);
  assert.deepEqual(parcelActions(p({ nextActions: [], carrier: { userId: "a" }, dispatch: { status: "accepted" } })), { dispatch: false, handOver: false, scans: [] });
});

test("parcels to collect are grouped per shop, parcels between hubs per route", () => {
  const p = (orderId: string, from: string, to: string, address: string | null) => ({ orderId, from, to, address });
  const groups = groupParcels([
    p("1", "Người bán", "Kho A", "Shop 1"),
    p("2", "Người bán", "Kho A", "Shop 2"),
    p("3", "Người bán", "Kho A", "Shop 1"),
    p("4", "Kho A", "Kho B", null),
    p("5", "Kho A", "Kho B", null),
  ]);
  assert.deepEqual(groups.map((g) => [g.address, g.parcels.map((x) => x.orderId)]), [
    ["Shop 1", ["1", "3"]],
    ["Shop 2", ["2"]],
    [null, ["4", "5"]],
  ]);
});

test("only what the admin edited is sent, so a stale form cannot undo an approval", () => {
  const was = { kind: "shipper", capacity: 30 };
  assert.deepEqual(changedFields(was, { ...was }), {});
  assert.deepEqual(changedFields(was, { kind: "shipper", capacity: 50 }), { capacity: 50 });
  assert.deepEqual(changedFields(was, { kind: "truck", capacity: 300 }), { kind: "truck", capacity: 300 });
});
