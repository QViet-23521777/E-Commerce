import { test } from "node:test";
import assert from "node:assert/strict";
import {
  legPoints,
  pointAlong,
  estimateRatio,
  currentDot,
  type GeoLeg,
  type GeoView,
} from "../lib/geo.ts";

const A = { lat: 10, lng: 106 };
const B = { lat: 10.5, lng: 106.5 };

function leg(over: Partial<GeoLeg> = {}): GeoLeg {
  return {
    seq: 1,
    mode: "road",
    status: "pending",
    plannedMin: 60,
    departedAt: null,
    fromPoint: A,
    toPoint: B,
    shape: "straight",
    polyline: null,
    ...over,
  };
}

function view(over: Partial<GeoView> = {}): GeoView {
  return {
    status: "created",
    currentLegSeq: 1,
    speed: 600,
    lastLocation: null,
    legs: [
      leg({ seq: 1, fromPoint: null, toPoint: A }),
      leg({ seq: 2, fromPoint: A, toPoint: B }),
      leg({ seq: 3, mode: "last_mile", fromPoint: B, toPoint: { lat: 10.6, lng: 106.6 } }),
    ],
    ...over,
  };
}

test("legPoints decodes a path, returns two points for straight and 32 for arc", () => {
  const path = legPoints(leg({ shape: "path", polyline: "_c`|@_c~eS_t`B_t`B" }));
  assert.deepEqual(path, [
    [10, 106],
    [10.5, 106.5],
  ]);
  assert.deepEqual(legPoints(leg()), [
    [10, 106],
    [10.5, 106.5],
  ]);
  const arc = legPoints(leg({ shape: "arc", mode: "air" }));
  assert.equal(arc.length, 32);
  assert.deepEqual(arc[0], [10, 106]);
  assert.deepEqual(arc[31], [10.5, 106.5]);
  // The control point bends the arc off the chord (lat - lng = -96).
  const mid = arc[16];
  assert.ok(Math.abs(mid[0] - mid[1] + 96) > 1e-3);
  assert.deepEqual(legPoints(leg({ fromPoint: null })), []);
  assert.deepEqual(legPoints(leg({ toPoint: null })), []);
});

test("pointAlong(…, 0.5) on a straight two-point line is its midpoint", () => {
  const p = pointAlong(
    [
      [10, 106],
      [10, 107],
    ],
    0.5,
  );
  assert.ok(p);
  assert.ok(Math.abs(p[0] - 10) < 1e-9);
  assert.ok(Math.abs(p[1] - 106.5) < 1e-9);
  assert.equal(pointAlong([], 0.5), null);
});

test("estimateRatio clamps to 0.95 and scales with speed", () => {
  const dep = "2026-12-09T00:00:00.000Z";
  const t0 = Date.parse(dep);
  assert.equal(estimateRatio(dep, 60, 600, t0 + 3000), 0.5);
  assert.equal(estimateRatio(dep, 60, 1200, t0 + 3000), 0.95);
  assert.equal(estimateRatio(dep, 60, 600, t0 + 3_600_000), 0.95);
  assert.equal(estimateRatio(dep, 60, 600, t0 - 1000), 0);
});

test("currentDot prefers GPS on out_for_delivery, is the hub when at_hub, the destination when delivered, null when cancelled", () => {
  const now = Date.parse("2026-12-09T00:00:03.000Z");
  const gps = currentDot(
    view({
      status: "out_for_delivery",
      currentLegSeq: 3,
      lastLocation: { lat: 10.55, lng: 106.55, at: "2026-12-09T00:00:02.000Z" },
    }),
    now,
  );
  assert.deepEqual(gps, { at: [10.55, 106.55], kind: "gps" });

  // Nobody's real position: at the hub it left, never a guess on the way to the buyer.
  const legs = view().legs.map((l) => ({ ...l, status: "in_transit", departedAt: "2026-12-09T00:00:00.000Z" }));
  assert.deepEqual(currentDot(view({ status: "out_for_delivery", currentLegSeq: 3, legs }), now), { at: [10.5, 106.5], kind: "hub" });

  const atHub = currentDot(view({ status: "at_hub", currentLegSeq: 2 }), now);
  // at_hub: the current leg has arrived, so the parcel sits at its toPoint.
  assert.deepEqual(atHub, { at: [10.5, 106.5], kind: "hub" });

  const delivered = currentDot(view({ status: "delivered", currentLegSeq: 3 }), now);
  assert.deepEqual(delivered, { at: [10.6, 106.6], kind: "hub" });

  assert.equal(currentDot(view({ status: "cancelled" }), now), null);

  const created = currentDot(view({ status: "created" }), now);
  assert.deepEqual(created, { at: [10, 106], kind: "hub" });

  const inTransit = currentDot(
    view({
      status: "in_transit",
      currentLegSeq: 2,
      legs: [
        leg({ seq: 1, fromPoint: null, toPoint: A, status: "done" }),
        leg({
          seq: 2,
          status: "in_transit",
          departedAt: "2026-12-09T00:00:00.000Z",
          fromPoint: { lat: 10, lng: 106 },
          toPoint: { lat: 10, lng: 107 },
        }),
      ],
    }),
    now,
  );
  assert.ok(inTransit);
  assert.equal(inTransit.kind, "estimate");
  assert.ok(Math.abs(inTransit.at[1] - 106.5) < 1e-6);
});

test("defaultPinCenter picks Hà Nội from the city text, else HCM", async () => {
  const { defaultPinCenter, HANOI_CENTER, HCM_CENTER } = await import("../lib/geo.ts");
  assert.deepEqual(defaultPinCenter("Hà Nội"), HANOI_CENTER);
  assert.deepEqual(defaultPinCenter("hanoi"), HANOI_CENTER);
  assert.deepEqual(defaultPinCenter("TP. Hồ Chí Minh"), HCM_CENTER);
  assert.deepEqual(defaultPinCenter(undefined), HCM_CENTER);
});
