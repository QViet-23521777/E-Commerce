import type { LatLng } from "../geo/osrm";
import { haversineKm } from "../gps/location";

// Which parcels go with whom, and in what order. Pure: no database, no clock, no
// randomness, so the same question always gets the same answer.

/** Roads are longer than the straight line, by about this much in a city. */
const ROAD = 1.3;
export const KM_PER_MIN = 25 / 60;
export const STOP_MIN = 5;
const MAX_TRIP_MIN = 240;
/** A plan this much dearer than the best one is not worth asking anybody about. */
const CLOSE = 1.1;
const MAX_ROUNDS = 30;
const EPS = 1e-6;
const MIN = 60_000;

/** `from` and `due` in ms; null when nobody was promised anything. */
export type Stop = {
  id: string;
  at: LatLng;
  from: number | null;
  due: number | null;
  appointment: boolean;
  /** Minutes before which nobody could be there; being late by less is nobody's fault. */
  soonest?: number;
  /** Row in the distance table; set by numbered(). */
  i?: number;
};
export type Courier = {
  id: string;
  room: number;
  /** The way back to the hub before they can load. */
  backKm: number;
  backMin: number;
  /** Accepted, still at the hub: goes on the same trip. */
  loaded: Stop[];
  /** Out delivering: used only for what the others have no room for. */
  second: boolean;
};
export type Trip = {
  courierId: string;
  /** Only the new parcels, in the order they are reached. */
  stopIds: string[];
  km: number;
  minutes: number;
  lateIds: string[];
  lateMin: number;
  /** Minutes the buyers of this trip wait, added up. */
  waitMin: number;
};
export type PlanKind = "balanced" | "shortest" | "on_time" | "fewest";
export type Option = { kind: PlanKind; trips: Trip[]; left: string[]; km: number; late: number; lateMin: number; cost: number };

/** `wait` is the price of a minute one buyer waits: it is what keeps a few people from getting all the work. */
type Weights = { trip: number; late: number; wait: number };
export const WAIT = 0.02;
const WEIGHTS: Record<PlanKind, Weights> = {
  balanced: { trip: 3, late: 0.5, wait: WAIT },
  shortest: { trip: 0.5, late: 0.05, wait: 0 },
  on_time: { trip: 1, late: 5, wait: WAIT },
  fewest: { trip: 15, late: 0.5, wait: 0 },
};

export const roadKm = (a: LatLng, b: LatLng): number => haversineKm(a, b) * ROAD;

type Walk = { km: number; minutes: number; /** Minutes until each stop, added up. */ wait: number; late: { stop: Stop; min: number }[] };

const walk = (hub: LatLng, order: Stop[], startMin: number, at: number): Walk => {
  let here = hub;
  let km = 0;
  let min = startMin;
  const late: Walk["late"] = [];
  let wait = 0;
  for (const s of order) {
    const leg = roadKm(here, s.at);
    km += leg;
    min += leg / KM_PER_MIN;
    if (s.from !== null) min = Math.max(min, (s.from - at) / MIN); // too early: waits
    if (s.due !== null) {
      const due = (s.due - at) / MIN;
      if (min > due + EPS) late.push({ stop: s, min: Math.max(0, min - Math.max(due, s.soonest ?? 0)) });
    }
    wait += min;
    min += STOP_MIN;
    here = s.at;
  }
  return { km, wait, minutes: min - startMin, late };
};

/** All distances, worked out once: they are asked for hundreds of thousands of times. 0 is the hub. */
type Legs = { n: number; km: Float64Array };
const legsOf = (hub: LatLng, stops: Stop[]): Legs => {
  const at = [hub, ...stops.map((s) => s.at)];
  const n = at.length;
  const km = new Float64Array(n * n);
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) km[a * n + b] = km[b * n + a] = roadKm(at[a], at[b]);
  stops.forEach((s, i) => (s.i = i + 1));
  return { n, km };
};
/** Copies, so that numbering them changes nothing the caller holds. */
const copied = (cs: Courier[]): Courier[] => cs.map((c) => ({ ...c, loaded: c.loaded.map((s) => ({ ...s })) }));

type Way = { c: Courier; order: Stop[]; base: number; cost: number; fresh: number };

const without = <T>(a: T[], i: number): T[] => [...a.slice(0, i), ...a.slice(i + 1)];
const withAt = <T>(a: T[], i: number, x: T): T[] => [...a.slice(0, i), x, ...a.slice(i)];

const solver = (legs: Legs, at: number, w: Weights) => {
  /** What a courier's way through `order` costs, with `extra` put in at `pos`. The same sums as walk(). */
  const cost = (c: Courier, order: Stop[], extra?: Stop, pos = -1): number => {
    let here = 0;
    let km = 0;
    let min = c.backMin;
    let late = 0;
    let wait = 0;
    const n = order.length + (extra ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const s: Stop = extra && i === pos ? extra : order[extra && i > pos ? i - 1 : i];
      const leg = legs.km[here * legs.n + s.i!];
      km += leg;
      min += leg / KM_PER_MIN;
      if (s.from !== null) min = Math.max(min, (s.from - at) / MIN);
      if (s.due !== null) late += Math.max(0, min - Math.max((s.due - at) / MIN, s.soonest ?? 0)) * (s.appointment ? 2 : 1);
      wait += min;
      min += STOP_MIN;
      here = s.i!;
    }
    return km + late * w.late + wait * w.wait + Math.max(0, min - c.backMin - MAX_TRIP_MIN) * 0.5;
  };
  const bestInsert = (c: Courier, order: Stop[], s: Stop): { order: Stop[]; cost: number } => {
    let at = order.length;
    let low = Infinity;
    for (let i = 0; i <= order.length; i++) {
      const n = cost(c, order, s, i);
      if (n < low - EPS) [at, low] = [i, n];
    }
    return { order: withAt(order, at, s), cost: low };
  };
  /** Moves and reversals inside one way until nothing helps. */
  const tidy = (c: Courier, start: Stop[]): { order: Stop[]; cost: number } => {
    let now = { order: start, cost: cost(c, start) };
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const before = now.cost;
      for (let i = 0; i < now.order.length; i++) {
        const moved = bestInsert(c, without(now.order, i), now.order[i]);
        if (moved.cost < now.cost - EPS) now = moved;
      }
      for (let i = 0; i < now.order.length - 1; i++) {
        for (let j = i + 1; j < now.order.length; j++) {
          const turned = [...now.order.slice(0, i), ...now.order.slice(i, j + 1).reverse(), ...now.order.slice(j + 1)];
          const n = cost(c, turned);
          if (n < now.cost - EPS) now = { order: turned, cost: n };
        }
      }
      if (now.cost > before - EPS) break;
    }
    return now;
  };
  const inOrder = (c: Courier, stops: Stop[]) => {
    let way: Stop[] = [];
    for (const s of stops) way = bestInsert(c, way, s).order;
    return tidy(c, way);
  };
  /** The price of going at all, on top of the way itself. */
  const setOff = (c: Courier, fresh: number) => (fresh > 0 ? w.trip + c.backKm : 0);

  const assign = (stops: Stop[], couriers: Courier[]): Way[] => {
    const ways: Way[] = couriers.map((c) => {
      const own = inOrder(c, c.loaded);
      return { c, order: own.order, base: own.cost, cost: own.cost, fresh: 0 };
    });
    const total = (x: Way) => x.cost - x.base + setOff(x.c, x.fresh);
    const put = (x: Way, to: { order: Stop[]; cost: number }, fresh: number) => Object.assign(x, to, { fresh });

    // Regret: place first the parcel that would lose most by getting its second choice.
    const open = [...stops];
    const price = open.map((s) => ways.map((x) => offer(x, s)));
    function offer(x: Way, s: Stop) {
      if (x.fresh >= x.c.room) return null;
      const to = bestInsert(x.c, x.order, s);
      return { to, add: to.cost - x.cost + setOff(x.c, x.fresh + 1) - setOff(x.c, x.fresh) };
    }
    while (open.length > 0) {
      let pick: { i: number; way: number; regret: number; add: number } | null = null;
      for (let i = 0; i < open.length; i++) {
        let first = -1;
        let a = Infinity;
        let b = Infinity;
        price[i].forEach((p, k) => {
          if (!p) return;
          if (p.add < a - EPS) [first, b, a] = [k, a, p.add];
          else if (p.add < b) b = p.add;
        });
        if (first < 0) continue;
        const regret = b === Infinity ? 1e9 : b - a;
        if (!pick || regret > pick.regret + EPS || (regret > pick.regret - EPS && a < pick.add - EPS)) pick = { i, way: first, regret, add: a };
      }
      if (!pick) break;
      const x = ways[pick.way];
      put(x, price[pick.i][pick.way]!.to, x.fresh + 1);
      open.splice(pick.i, 1);
      price.splice(pick.i, 1);
      open.forEach((s, i) => (price[i][pick!.way] = offer(x, s)));
    }

    for (let round = 0; round < MAX_ROUNDS; round++) {
      let better = false;
      // Hand one parcel to someone else.
      for (const a of ways) {
        for (const s of a.order.filter((o) => !a.c.loaded.includes(o))) {
          const rest = a.order.filter((o) => o !== s);
          const left = { order: rest, cost: cost(a.c, rest) };
          const save = total(a) - (left.cost - a.base + setOff(a.c, a.fresh - 1));
          let best: { x: Way; to: { order: Stop[]; cost: number }; add: number } | null = null;
          for (const x of ways) {
            if (x === a || x.fresh >= x.c.room) continue;
            const to = bestInsert(x.c, x.order, s);
            const add = to.cost - x.cost + setOff(x.c, x.fresh + 1) - setOff(x.c, x.fresh);
            if (!best || add < best.add - EPS) best = { x, to, add };
          }
          if (best && best.add < save - EPS) {
            put(a, left, a.fresh - 1);
            put(best.x, best.to, best.x.fresh + 1);
            better = true;
          }
        }
      }
      // Trade one for one.
      for (let i = 0; i < ways.length; i++) {
        for (let j = i + 1; j < ways.length; j++) {
          const [a, b] = [ways[i], ways[j]];
          for (const s of a.order.filter((o) => !a.c.loaded.includes(o))) {
            if (!a.order.includes(s)) continue;
            for (const t of b.order.filter((o) => !b.c.loaded.includes(o))) {
              const toA = bestInsert(a.c, a.order.filter((o) => o !== s), t);
              if (toA.cost >= a.cost + b.cost - EPS) continue;
              const toB = bestInsert(b.c, b.order.filter((o) => o !== t), s);
              if (toA.cost + toB.cost < a.cost + b.cost - EPS) {
                put(a, toA, a.fresh);
                put(b, toB, b.fresh);
                better = true;
                break;
              }
            }
          }
        }
      }
      // Hand over a whole trip.
      for (const a of ways) {
        if (a.fresh === 0) continue;
        const mine = a.order.filter((o) => !a.c.loaded.includes(o));
        for (const x of ways) {
          if (x === a || x.c.room - x.fresh < mine.length) continue;
          let way = x.order;
          for (const s of mine) way = bestInsert(x.c, way, s).order;
          const to = tidy(x.c, way);
          const now = total(a) + total(x);
          const then = to.cost - x.base + setOff(x.c, x.fresh + mine.length);
          if (then < now - EPS) {
            const own = a.order.filter((o) => a.c.loaded.includes(o));
            put(x, to, x.fresh + mine.length);
            put(a, tidy(a.c, own), 0);
            better = true;
            break;
          }
        }
      }
      for (const x of ways) {
        const t = tidy(x.c, x.order);
        if (t.cost < x.cost - EPS) {
          put(x, t, x.fresh);
          better = true;
        }
      }
      if (!better) break;
    }
    return ways.filter((x) => x.fresh > 0);
  };
  return { assign, inOrder };
};

const tripOf = (hub: LatLng, legs: Legs, c: Courier, order: Stop[], at: number): Trip => {
  const own = c.loaded.length === 0 ? null : walk(hub, solver(legs, at, WEIGHTS.balanced).inOrder(c, c.loaded).order, c.backMin, at);
  const all = walk(hub, order, c.backMin, at);
  const mine = new Set(c.loaded.map((s) => s.id));
  return {
    courierId: c.id,
    stopIds: order.filter((s) => !mine.has(s.id)).map((s) => s.id),
    km: Math.max(0, c.backKm + all.km - (own?.km ?? 0)),
    minutes: c.backMin + all.minutes,
    waitMin: all.wait - (own?.wait ?? 0),
    lateIds: all.late.map((l) => l.stop.id),
    lateMin: all.late.reduce((n, l) => n + l.min * (l.stop.appointment ? 2 : 1), 0),
  };
};

const FAIR_MIN = 10;

/**
 * While most colleagues are out, whoever is at the hub takes a fair share of what waits,
 * not all they can hold: the others will be back long before a full round is over.
 */
export const fairShare = (couriers: Courier[], waiting: number, team: number): Courier[] => {
  const here = couriers.filter((c) => !c.second).length;
  if (here * 3 > team) return couriers;
  const share = Math.max(FAIR_MIN, Math.ceil(waiting / team));
  return couriers.map((c) => ({ ...c, room: Math.min(c.room, share) }));
};

/** Due this soon: goes now, wherever it is. */
const PRESSING_MIN = 120;
const pressing = (s: Stop, at: number) => s.due !== null && s.due <= at + PRESSING_MIN * MIN;

/**
 * Which parcels to plan now when not all can go. Give the most urgent first. What is due
 * soon goes; the rest of the places are for parcels around the most urgent one, because
 * the most urgent alone lie scattered all over and make long trips.
 */
export const pickStops = (stops: Stop[], room: number, max: number, at: number): Stop[] => {
  const n = Math.min(room, max);
  if (stops.length <= n) return stops;
  if (n <= 0) return [];
  const from = stops[0].at;
  return stops
    .map((s, i) => ({ s, i, soon: i === 0 || (room < stops.length && pressing(s, at)), km: haversineKm(from, s.at) }))
    .sort((a, b) => Number(b.soon) - Number(a.soon) || (a.soon ? a.i - b.i : a.km - b.km || a.i - b.i))
    .slice(0, n)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s);
};

/** The best way for this courier through a load somebody else chose. */
export const routeOf = (hub: LatLng, stops: Stop[], courier: Courier, at: number): Trip => {
  const [c] = copied([courier]);
  const all = [...c.loaded, ...stops.map((s) => ({ ...s }))];
  const legs = legsOf(hub, all);
  return tripOf(hub, legs, c, solver(legs, at, WEIGHTS.balanced).inOrder(c, all).order, at);
};

/**
 * Up to four ways to send these parcels out, best first. Give the most urgent parcels
 * first: when there is not room for all, the last ones are left.
 */
export const planLastMile = (hub: LatLng, stops: Stop[], couriers: Courier[], at: number): { options: Option[]; clear: boolean } => {
  const roomIn = (cs: Courier[]) => cs.reduce((n, c) => n + Math.max(0, c.room), 0);
  const all = copied(couriers);
  const near = all.filter((c) => !c.second && c.room > 0);
  const out = all.filter((c) => c.second && c.room > 0);
  // The first one there decides what could have been on time at all.
  const reach = (s: Stop, cs: Courier[]) => Math.min(...cs.map((c) => c.backMin)) + roadKm(hub, s.at) / KM_PER_MIN;
  const withSoonest = (xs: Stop[], cs: Courier[]) => xs.map((s) => ({ ...s, soonest: reach(s, cs) }));
  const now = withSoonest(stops.slice(0, roomIn(near)), near);
  const rest = stops.slice(now.length);
  // Whoever is out delivering is only called on for what cannot wait until they are back.
  const later = withSoonest(rest.filter((s) => pressing(s, at)).slice(0, roomIn(out)), out);
  const left = rest.filter((s) => !later.some((l) => l.id === s.id)).map((s) => s.id);

  const legs = legsOf(hub, [...now, ...later, ...all.flatMap((c) => c.loaded)]);
  const options = (Object.keys(WEIGHTS) as PlanKind[]).map((kind): Option => {
    const s = solver(legs, at, WEIGHTS[kind]);
    const ways = [...(now.length ? s.assign(now, near) : []), ...(later.length ? s.assign(later, out) : [])];
    const trips = ways.map((x) => tripOf(hub, legs, x.c, x.order, at));
    const sum = (f: (t: Trip) => number) => trips.reduce((n, t) => n + f(t), 0);
    const over = sum((t) => Math.max(0, t.minutes - MAX_TRIP_MIN));
    const [km, lateMin] = [sum((t) => t.km), sum((t) => t.lateMin)];
    return {
      kind,
      trips,
      left,
      km,
      lateMin,
      late: sum((t) => t.lateIds.length),
      cost: km + trips.length * WEIGHTS.balanced.trip + lateMin * WEIGHTS.balanced.late + sum((t) => t.waitMin) * WAIT + over * 0.5,
    };
  });
  if (options[0].trips.length === 0) return { options: [], clear: true };

  options.sort((a, b) => a.cost - b.cost);
  const kept: Option[] = [];
  for (const o of options) {
    const beaten = kept.some((k) => k.km <= o.km + 0.05 && k.trips.length <= o.trips.length && k.lateMin <= o.lateMin + 0.5);
    if (!beaten) kept.push(o);
  }
  return { options: kept, clear: kept.length === 1 || kept[1].cost > kept[0].cost * CLOSE };
};

export type Vehicle = {
  id: string;
  room: number;
  truck: boolean;
  /** Already took something for the same place and has not left. */
  loadingSameWay: boolean;
  /** On the road: only after those who are here. */
  busy: boolean;
  km: number | null;
};

/** Parcels that all go to one place: as few vehicles as possible, and no bigger than needed. */
export const fillVehicles = (ids: string[], vehicles: Vehicle[]): { trips: { courierId: string; ids: string[] }[]; left: string[] } => {
  const free = vehicles.filter((v) => v.room > 0);
  const trips: { courierId: string; ids: string[] }[] = [];
  let left = [...ids];
  const byRank = (a: Vehicle, b: Vehicle) =>
    Number(b.loadingSameWay) - Number(a.loadingSameWay) ||
    Number(a.busy) - Number(b.busy) ||
    Number(b.truck) - Number(a.truck) ||
    a.room - b.room ||
    (a.km ?? Infinity) - (b.km ?? Infinity) ||
    (a.id < b.id ? -1 : 1);
  while (left.length > 0 && free.length > 0) {
    const fits = free.filter((v) => v.room >= left.length).sort(byRank)[0];
    const v = fits ?? [...free].sort((a, b) => Number(a.busy) - Number(b.busy) || b.room - a.room || byRank(a, b))[0];
    trips.push({ courierId: v.id, ids: left.slice(0, v.room) });
    left = left.slice(v.room);
    free.splice(free.indexOf(v), 1);
  }
  return { trips, left };
};
