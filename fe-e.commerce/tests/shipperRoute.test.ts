import { test } from "node:test";
import assert from "node:assert/strict";
import { distanceText, routeOrigin, routeTarget, targetKey } from "../lib/shipperRoute.ts";

const hub = { name: "Kho Quận 7", lat: 10.73, lng: 106.72 };
const jobs = [
  { orderId: "a", dest: { lat: 10.8, lng: 106.7 } },
  { orderId: "b", dest: { lat: 10.9, lng: 106.7 } },
  { orderId: "c", dest: null },
];

test("the picked stop wins, then the one being delivered, then the first", () => {
  const key = (picked: string | null, active: string | null) => targetKey(routeTarget(jobs, picked, active, [], hub));
  assert.equal(key("b", "a"), "b");
  assert.equal(key(null, "b"), "b");
  assert.equal(key(null, null), "a");
  assert.equal(key("finished", null), "a");
  assert.equal(routeTarget(jobs, "c", null, [], hub), null);
});

test("without deliveries the way leads to the hub only when a load needs it", () => {
  const go = (p: { from: string; to: string; handedOver: boolean }[]) => targetKey(routeTarget([], null, null, p, hub));
  assert.equal(go([]), "");
  assert.equal(go([{ from: hub.name, to: "Người nhận", handedOver: false }]), "hub");
  assert.equal(go([{ from: "Người bán", to: hub.name, handedOver: true }]), "hub");
  assert.equal(go([{ from: "Người bán", to: hub.name, handedOver: false }]), "");
  assert.equal(go([{ from: hub.name, to: "Kho khác", handedOver: true }]), "");
  // An older backend sends no hub position.
  const load = [{ from: hub.name, to: "Người nhận", handedOver: false }];
  assert.equal(routeTarget([], null, null, load, { name: hub.name }), null);
});

test("the starting point moves only after 100 m", () => {
  const p = { lat: 10, lng: 106 };
  assert.equal(routeOrigin(p, { lat: 10.0005, lng: 106 }), p);
  const far = { lat: 10.002, lng: 106 };
  assert.equal(routeOrigin(p, far), far);
  assert.equal(routeOrigin(null, p), p);
});

test("distances read in metres, then kilometres", () => {
  assert.equal(distanceText(347, "vi"), "350 m");
  assert.equal(distanceText(3240, "vi"), "3,2 km");
  assert.equal(distanceText(3240, "en"), "3.2 km");
  assert.equal(distanceText(996, "en"), "1 km");
});
