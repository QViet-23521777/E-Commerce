import { test } from "node:test";
import assert from "node:assert/strict";
import { minutesLeft, type Held } from "../dispatch/eta";

const home = { lat: 10.7, lng: 106.7 };
const north = (km: number) => ({ lat: home.lat + km / 111, lng: home.lng });
const item = (orderId: string, o: Partial<Held> = {}): Held => ({ orderId, kind: "last_mile", pending: false, goal: null, from: null, to: null, plannedMin: 60, goneMin: null, ...o });
const left = (held: Held[], at: { lat: number; lng: number } | null = home) => Object.fromEntries(minutesLeft(held, at, home));

test("farther takes longer, and stops before it count", () => {
  const near = left([item("a", { goal: north(2) })]).a;
  const far = left([item("a", { goal: north(20) })]).a;
  assert.ok(near < 20 && far > 55, `${near} ${far}`);
  const both = left([item("far", { goal: north(20) }), item("near", { goal: north(2) })]);
  assert.equal(both.near, near);
  assert.ok(both.far > far && both.far <= far + 6, "one more stop on the same road");
  assert.ok(left([item("a", { goal: north(20) })], north(18)).a < near + 1, "nearly there");
});

test("what still lies at the hub comes after what is on board, with the way back", () => {
  const r = left([item("out", { goal: north(10) }), item("hub", { goal: north(1), pending: true })]);
  assert.ok(r.hub > r.out * 1.8, JSON.stringify(r));
});

test("an unknown door or an unknown driver still gives a number", () => {
  assert.ok(left([item("a")]).a > 5);
  assert.ok(left([item("a", { goal: north(5) })], null).a > 5);
});

test("for a hub: the share of the road that is left, or of the planned time", () => {
  const road = item("t", { kind: "transfer", from: home, to: north(100), plannedMin: 200, goneMin: 50 });
  assert.equal(left([road], north(75)).t, 50);
  assert.equal(left([road], null).t, 150);
  assert.equal(left([{ ...road, goneMin: 900 }], null).t, 0);
  assert.equal(left([{ ...road, pending: true }]).t, 200);
  const shop = item("p", { kind: "pickup", goal: north(10), to: home, pending: true });
  assert.ok(left([shop]).p > left([{ ...shop, pending: false }], north(5)).p);
});
