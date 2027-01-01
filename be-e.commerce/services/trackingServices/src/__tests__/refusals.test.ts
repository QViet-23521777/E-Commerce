import { test } from "node:test";
import assert from "node:assert/strict";
import type { Stop } from "../dispatch/planner";
import { areaOf, checkReason, factsOf, fitLoads, limitOf, suits, type Person, type Refusal } from "../dispatch/refusals";

const hub = { lat: 10.73, lng: 106.72 };
let n = 0;
const stop = (north: number, east: number, due: number | null = null): Stop => ({
  id: `s${++n}`, at: { lat: hub.lat + north / 111, lng: hub.lng + east / 109 }, from: null, due, appointment: false,
});
const many = (k: number, north: number, east: number) => Array.from({ length: k }, (_, i) => stop(north + i * 0.1, east));
const no = (reason: Refusal["reason"], value: number | null = null, area: Refusal["area"] = null): Refusal => ({ reason, value, area, at: 0 });
const person = (id: string, room = 20, limit?: Person["limit"]): Person => ({ id, limit, courier: { id, room, backKm: 0, backMin: 0, loaded: [], second: false } });
const MIN = 60_000;
const three = () => [...many(3, 5, 0), ...many(3, 0, 5), ...many(2, -5, 0)];

test("places fall into four directions, or near the hub", () => {
  assert.deepEqual([[5, 0], [0, 5], [-5, 0], [0, -5], [0.5, 0.5]].map(([a, b]) => areaOf(hub, stop(a, b).at)), ["N", "E", "S", "W", "near"]);
});

test("'too many' is checked against what they usually take, then against how spread the parcels are", () => {
  const spread = factsOf(hub, three(), 0);
  const north = factsOf(hub, many(12, 5, 0), 0);
  assert.deepEqual([spread.spread, north.spread, north.areas], [true, false, { N: 12 }]);
  assert.equal(checkReason(no("many", 4), spread, 10, 30), "spread");
  assert.equal(checkReason(no("many", 5), north, 8, 30), "confirmed");
  assert.equal(checkReason(no("many", 5), north, 20, 30), "unclear");
  assert.equal(checkReason(no("many", 4), north, null, 20), "confirmed");
  assert.equal(checkReason(no("far"), spread, null, 30), "spread");
  assert.equal(checkReason(no("far"), north, null, 30), "confirmed");
});

test("one stray parcel does not make a load spread", () => {
  assert.equal(factsOf(hub, [...many(9, 5, 0), stop(0, 5)], 0).spread, false);
});

test("what a reason rules out afterwards", () => {
  const f = factsOf(hub, three(), 0);
  assert.equal(suits(limitOf(no("many", 4), f, "confirmed"), f, 0), false);
  assert.equal(suits(limitOf(no("far"), f, "confirmed"), f, 0), false);
  assert.equal(suits(limitOf(no("off"), f, "confirmed"), f, 1e12), false);
  assert.equal(suits(limitOf(no("direction", null, "N"), f, "confirmed"), f, 0), false);
  assert.equal(suits(limitOf(no("direction", null, "N"), f, "confirmed"), { ...f, areas: { N: 3, near: 2 } }, 0), true);
  assert.deepEqual([14, 15].map((m) => suits(limitOf(no("later", 15), f, "confirmed"), f, m * MIN)), [false, true]);
  assert.equal(suits(limitOf(no("other"), f, "confirmed"), f, 0), true);
  assert.equal(suits(undefined, f, 0), true);
  // Called too many while the trouble was the directions: one direction is fine, however many.
  const either = limitOf(no("many", 4), f, "spread");
  assert.deepEqual([{ count: 6, areas: { N: 6 } }, { count: 6, areas: { N: 3, S: 3 } }, { count: 4, areas: { N: 2, S: 2 } }].map((x) => suits(either, { ...f, ...x }, 0)), [true, false, true]);
});

const check = (stops: Stop[], fit: ReturnType<typeof fitLoads>) => {
  const out = [...fit.loads.flatMap((l) => l.stops), ...fit.left].map((s) => s.id).sort();
  assert.deepEqual(out, stops.map((s) => s.id).sort(), "every parcel exactly once");
  assert.equal(new Set(fit.loads.map((l) => l.driverId)).size, fit.loads.length);
};

test("by area: one direction each, even for someone who called it too many", () => {
  const stops = [...many(6, 5, 0), ...many(5, 0, 5), stop(0.3, 0.3)];
  const fit = fitLoads(hub, stops, [person("a", 20, { max: 4, orOneWay: true }), person("b"), person("c")], "areas", 0);
  check(stops, fit);
  assert.equal(fit.left.length, 0);
  assert.equal(fit.loads.length, 2);
  for (const l of fit.loads) assert.equal(new Set(l.stops.map((s) => areaOf(hub, s.at)).filter((a) => a !== "near")).size, 1);
});

test("smaller: never more than they said, nor than they have room for, nor farther", () => {
  const stops = many(12, 5, 0);
  const fit = fitLoads(hub, stops, [person("a", 20, { max: 5 }), person("b", 3), person("c", 20, { maxKm: 1 })], "smaller", 0);
  check(stops, fit);
  assert.deepEqual(fit.loads.map((l) => [l.driverId, l.stops.length]), [["a", 5], ["b", 3]]);
  assert.equal(fit.left.length, 4);
});

test("nobody who is off or comes later gets a load before their time", () => {
  const people = [person("off", 20, { out: true }), person("later", 20, { from: 15 * MIN })];
  assert.equal(fitLoads(hub, three(), people, "smaller", 14 * MIN).loads.length, 0);
  assert.equal(fitLoads(hub, three(), people, "smaller", 15 * MIN).loads[0].driverId, "later");
});

test("sixty parcels and twenty five people stay quick", () => {
  const stops = Array.from({ length: 60 }, (_, i) => stop(Math.sin(i) * 8, Math.cos(i * 1.7) * 8));
  const people = Array.from({ length: 25 }, (_, i) => person(`p${i}`, 20, i % 3 ? { max: 3 + (i % 5) } : { maxKm: 9 }));
  const t = performance.now();
  for (const how of ["smaller", "areas"] as const) check(stops, fitLoads(hub, stops, people, how, 0));
  assert.ok(performance.now() - t < 3000, `${performance.now() - t} ms`);
});
