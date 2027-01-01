import { test } from "node:test";
import assert from "node:assert/strict";
import { Courier, Stop, WAIT, fairShare, fillVehicles, pickStops, planLastMile, routeOf } from "../dispatch/planner";

const HUB = { lat: 10.73, lng: 106.72 };
const AT = Date.parse("2026-12-31T09:00:00+07:00");
const min = (n: number) => AT + n * 60_000;
/** km north and east of the hub. */
const stop = (id: string, n: number, e: number, o: Partial<Stop> = {}): Stop => ({
  id, at: { lat: HUB.lat + n / 111, lng: HUB.lng + e / 109 }, from: null, due: null, appointment: false, ...o,
});
const courier = (id: string, o: Partial<Courier> = {}): Courier => ({ id, room: 30, backKm: 0, backMin: 0, loaded: [], second: false, ...o });
const random = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);
const best = (stops: Stop[], cs: Courier[]) => planLastMile(HUB, stops, cs, AT).options[0];
const whoHas = (o: { trips: { courierId: string; stopIds: string[] }[] }, id: string) => o.trips.find((t) => t.stopIds.includes(id))?.courierId;

test("every parcel is in one trip or left, and no one gets more than they have room for", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const r = random(seed);
    const stops = Array.from({ length: 1 + Math.floor(r() * 14) }, (_, i) =>
      stop(`o${i}`, r() * 16 - 8, r() * 16 - 8, r() < 0.4 ? { due: min(r() * 300), appointment: r() < 0.5 } : {}));
    const cs = Array.from({ length: Math.floor(r() * 5) }, (_, i) =>
      courier(`c${i}`, { room: Math.floor(r() * 6), second: r() < 0.3, loaded: r() < 0.3 ? [stop(`have${i}`, r() * 8, r() * 8)] : [] }));
    for (const o of planLastMile(HUB, stops, cs, AT).options) {
      const all = [...o.trips.flatMap((t) => t.stopIds), ...o.left].sort();
      assert.deepEqual(all, stops.map((s) => s.id).sort(), `seed ${seed}`);
      for (const t of o.trips) assert.ok(t.stopIds.length <= cs.find((c) => c.id === t.courierId)!.room, `seed ${seed}`);
      assert.equal(new Set(o.trips.map((t) => t.courierId)).size, o.trips.length);
      const room = (second: boolean) => cs.filter((c) => c.second === second).reduce((n, c) => n + c.room, 0);
      assert.ok(o.left.length <= Math.max(0, stops.length - room(false)) && o.left.length >= stops.length - room(false) - room(true));
    }
  }
});

test("two areas far apart go to two people, one area to one", () => {
  const north = [stop("n1", 9, 0), stop("n2", 9.3, 0.2), stop("n3", 9.1, -0.3)];
  const south = [stop("s1", -9, 0), stop("s2", -9.2, 0.3), stop("s3", -9.4, 0)];
  const two = best([...north, ...south], [courier("a"), courier("b")]);
  assert.equal(two.trips.length, 2);
  for (const area of [north, south]) assert.equal(new Set(area.map((s) => whoHas(two, s.id))).size, 1);
  assert.equal(best(north, [courier("a"), courier("b")]).trips.length, 1);
});

test("someone already loaded for the same area takes the new parcels too", () => {
  const o = best([stop("x", 7, 0)], [courier("a"), courier("b", { loaded: [stop("have", 7.2, 0)] }), courier("c", { loaded: [stop("else", -7, 0)] })]);
  assert.equal(whoHas(o, "x"), "b");
  assert.ok(o.km < 1, `${o.km}`);
});

test("a time agreed with the buyer beats a shorter way", () => {
  const o = best([stop("near", 3, 0), stop("agreed", -6, 0, { due: min(25), appointment: true })], [courier("a")]);
  assert.deepEqual(o.trips[0].stopIds, ["agreed", "near"]);
  assert.equal(o.late, 0);
});

test("a parcel that is late already does not drown everything else", () => {
  const stops = [stop("old", 2, 0, { due: AT - 86_400_000 }), stop("n", 8, 0), stop("s", -8, 0)];
  const { options, clear } = planLastMile(HUB, stops, [courier("a"), courier("b")], AT);
  assert.ok(options[0].cost < 60, `${options[0].cost}`);
  assert.ok(options.every((o) => o.late === 1));
  assert.equal(typeof clear, "boolean");
});

test("arriving before the agreed time means waiting, which can make the next one late", () => {
  const t = routeOf(HUB, [stop("a", 1, 0, { from: min(60), due: min(240), appointment: true })], courier("c"), AT);
  assert.ok(t.minutes >= 60, `${t.minutes}`);
});

test("real room counts: 45 parcels go in one trip when someone has room for 50", () => {
  const stops = Array.from({ length: 45 }, (_, i) => stop(`o${i}`, 3 + (i % 7) * 0.05, (i % 5) * 0.05));
  const o = best(stops, [courier("big", { room: 50 })]);
  assert.deepEqual(o.trips.map((t) => [t.courierId, t.stopIds.length]), [["big", 45]]);
});

test("people out delivering are used only for what the others cannot take, the most urgent stays with the others", () => {
  const stops = [stop("a", 1, 0, { due: min(80) }), stop("b", 1.1, 0, { due: min(90) }), stop("c", 1.2, 0, { due: min(100) })];
  const busy = courier("busy", { second: true, backKm: 1 });
  assert.equal(best(stops, [busy, courier("free")]).trips.length, 1);
  const o = best(stops, [busy, courier("free", { room: 2 })]);
  assert.deepEqual([whoHas(o, "a"), whoHas(o, "b"), whoHas(o, "c")], ["free", "free", "busy"]);
  // What can wait stays until somebody is back.
  assert.deepEqual(best(stops.map((s) => ({ ...s, due: min(600) })), [busy, courier("free", { room: 2 })]).left, ["c"]);
});

test("while most are out, whoever is here takes a share of the backlog, not all of it", () => {
  const rooms = (cs: Courier[], waiting: number, team: number) => fairShare(cs, waiting, team).map((c) => c.room);
  assert.deepEqual(rooms([courier("a")], 200, 14), [15]);
  assert.deepEqual(rooms([courier("a")], 90, 14), [10]);
  assert.deepEqual(rooms([courier("a")], 200, 1), [30], "nobody else will come");
  assert.deepEqual(rooms([courier("a"), courier("b")], 200, 5), [30, 30], "most are here");
  assert.deepEqual(rooms([courier("a", { room: 4 })], 200, 14), [4]);
});

test("a big rush is planned area by area, the most urgent first, never more than there is room for", () => {
  const stops = [stop("urgent", 5, 0), ...Array.from({ length: 20 }, (_, i) => [stop(`n${i}`, 5, i / 50), stop(`s${i}`, -5, i / 50)]).flat()];
  const got = pickStops(stops, 100, 15, AT).map((s) => s.id);
  assert.equal(got.length, 15);
  assert.ok(got.includes("urgent") && !got.some((id) => id.startsWith("s")), got.join());
  assert.deepEqual(pickStops(stops, 3, 15, AT).map((s) => s.id), ["urgent", "n0", "n1"]);
  // Not enough room: what is due soon goes, wherever it is.
  const soon = stops.map((s) => (s.id === "s3" ? { ...s, due: min(60) } : s));
  assert.deepEqual(pickStops(soon, 3, 15, AT).map((s) => s.id), ["urgent", "n0", "s3"]);
  assert.equal(pickStops(stops, 0, 15, AT).length, 0);
});

test("much work is shared: with enough people, nobody gets a whole day while others stand by", () => {
  const r = random(11);
  const stops = Array.from({ length: 60 }, (_, i) => stop(`o${i}`, r() * 12 - 6, r() * 12 - 6));
  const o = best(stops, Array.from({ length: 6 }, (_, i) => courier(`c${i}`, { room: 60 })));
  assert.ok(o.trips.length >= 3 && Math.max(...o.trips.map((t) => t.minutes)) < 241, JSON.stringify(o.trips.map((t) => t.minutes)));
});

test("odd input still ends in a valid plan", () => {
  const same = Array.from({ length: 20 }, (_, i) => stop(`o${i}`, 2, 2));
  assert.equal(best(same, [courier("a")]).trips[0].stopIds.length, 20);
  assert.equal(best([stop("x", 0, 0)], [courier("a", { room: 1 })]).trips.length, 1);
  assert.equal(best(same, [courier("a", { room: 1 })]).left.length, 19);
  assert.deepEqual(planLastMile(HUB, same, [], AT), { options: [], clear: true });
  assert.deepEqual(planLastMile(HUB, [], [courier("a")], AT), { options: [], clear: true });
});

test("the same question gets the same answer; plans kept each win at something", () => {
  const r = random(7);
  const stops = Array.from({ length: 18 }, (_, i) => stop(`o${i}`, r() * 14 - 7, r() * 14 - 7, i % 3 ? {} : { due: min(40 + r() * 90) }));
  const cs = [courier("a", { room: 9 }), courier("b", { room: 9 }), courier("c", { room: 9 })];
  const one = planLastMile(HUB, stops, cs, AT);
  assert.deepEqual(planLastMile(HUB, stops, cs, AT), one);
  one.options.slice(1).forEach((o, i) => {
    const b = one.options[i];
    assert.ok(o.cost >= b.cost);
    assert.ok(one.options.slice(0, i + 1).every((k) => o.km < k.km || o.trips.length < k.trips.length || o.lateMin < k.lateMin));
  });
});

test("close to the true best on small cases", () => {
  let worst = 1;
  for (let seed = 1; seed <= 30; seed++) {
    const r = random(seed * 31);
    const stops = Array.from({ length: 6 }, (_, i) => stop(`o${i}`, r() * 14 - 7, r() * 14 - 7, r() < 0.4 ? { due: min(20 + r() * 80) } : {}));
    const cs = [courier("a", { room: 4 }), courier("b", { room: 4 })];
    const found = best(stops, cs).cost;
    // Every split; every order inside each part.
    const orders = (xs: Stop[]): Stop[][] => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((o) => [x, ...o])));
    const soonest = (s: Stop) => routeOf(HUB, [s], courier("z"), AT).minutes - 5;
    const price = (xs: Stop[]) => {
      if (xs.length === 0) return 0;
      let low = Infinity;
      for (const o of orders(xs)) {
        let [here, km, t, late, wait] = [HUB, 0, 0, 0, 0];
        for (const s of o) {
          const [dy, dx] = [(s.at.lat - here.lat) * Math.PI / 180, (s.at.lng - here.lng) * Math.PI / 180];
          const h = Math.sin(dy / 2) ** 2 + Math.cos(here.lat * Math.PI / 180) * Math.cos(s.at.lat * Math.PI / 180) * Math.sin(dx / 2) ** 2;
          const leg = 2 * 6371 * Math.asin(Math.sqrt(h)) * 1.3;
          km += leg;
          t += leg / (25 / 60);
          if (s.due !== null) late += Math.max(0, t - Math.max((s.due - AT) / 60_000, soonest(s)));
          wait += t;
          t += 5;
          here = s.at;
        }
        low = Math.min(low, km + 3 + late * 0.5 + wait * WAIT);
      }
      return low;
    };
    let truth = Infinity;
    for (let m = 0; m < 64; m++) {
      const a = stops.filter((_, i) => m & (1 << i));
      if (a.length <= 4 && 6 - a.length <= 4) truth = Math.min(truth, price(a) + price(stops.filter((s) => !a.includes(s))));
    }
    assert.ok(found > truth - 0.01, `seed ${seed}: ${found} below the best possible ${truth}`);
    worst = Math.max(worst, found / truth);
  }
  console.log(`worst case is ${((worst - 1) * 100).toFixed(1)}% above the best possible`);
  assert.ok(worst < 1.1, `${worst}`);
});

test("a full pass is quick", () => {
  const r = random(3);
  const stops = Array.from({ length: 60 }, (_, i) => stop(`o${i}`, r() * 20 - 10, r() * 20 - 10, i % 4 ? {} : { due: min(60 + r() * 120) }));
  const cs = Array.from({ length: 25 }, (_, i) => courier(`c${i}`, { room: 5 + (i % 4) * 5 }));
  const t = performance.now();
  planLastMile(HUB, stops, cs, AT);
  const ms = performance.now() - t;
  console.log(`60 parcels, 25 people: ${Math.round(ms)} ms`);
  assert.ok(ms < 1500, `${ms}`);
});

test("one place: the fullest use of one vehicle, the largest first when it takes several", () => {
  const v = (id: string, room: number, o = {}) => ({ id, room, truck: false, loadingSameWay: false, busy: false, km: null, ...o });
  const ids = Array.from({ length: 120 }, (_, i) => `o${i}`);
  const names = (n: number, vs: ReturnType<typeof v>[]) => fillVehicles(ids.slice(0, n), vs).trips.map((t) => [t.courierId, t.ids.length]);
  assert.deepEqual(names(120, [v("bike", 30), v("t1", 300, { truck: true })]), [["t1", 120]]);
  assert.deepEqual(names(20, [v("t1", 300, { truck: true }), v("t2", 40, { truck: true }), v("bike", 30)]), [["t2", 20]]);
  assert.deepEqual(names(20, [v("t2", 40, { truck: true }), v("t1", 280, { truck: true, loadingSameWay: true })]), [["t1", 20]]);
  assert.deepEqual(names(5, [v("far", 30, { km: 9 }), v("close", 30, { km: 1 })]), [["close", 5]]);
  assert.deepEqual(names(5, [v("away", 300, { truck: true, busy: true }), v("here", 30)]), [["here", 5]]);
  assert.deepEqual(names(50, [v("a", 30), v("b", 40)]), [["b", 40], ["a", 10]]);
  assert.equal(fillVehicles(ids, [v("a", 30), v("full", 0)]).left.length, 90);
});
