import type { LatLng } from "../geo/osrm";
import { Courier, Stop, roadKm, routeOf } from "./planner";

// Why drivers say no, whether the numbers agree, and which smaller loads would
// suit them. Pure: no database, no clock. The reason only steers the next step;
// a driver may always decline.

export const REASONS = ["many", "far", "later", "direction", "off", "other"] as const;
export type Reason = (typeof REASONS)[number];
export const AREAS = ["N", "E", "S", "W", "near"] as const;
export type Area = (typeof AREAS)[number];
export const LATER_MIN = [15, 30, 60] as const;

export type Refusal = { reason: Reason; value: number | null; area: Area | null; at: number };
export type Areas = Partial<Record<Area, number>>;
export type LoadFacts = { count: number; km: number; areas: Areas; spread: boolean };
/** confirmed: the numbers agree. spread: the real trouble is parcels in several directions. */
export type Verdict = "confirmed" | "spread" | "unclear";
/** `orOneWay`: what they said, or any one direction, since being sent all over was the real trouble. */
export type Limit = { max?: number; maxKm?: number; orOneWay?: true; area?: Area; from?: number; out?: true };

/** Closer to the hub than this is on everybody's way. */
const NEAR_KM = 2;
/** A direction counts once it holds this share of the parcels. */
const SHARE = 0.25;
/** Someone who finds it too far is offered this much of the distance. */
const FAR_PART = 0.7;

export const areaOf = (hub: LatLng, at: LatLng): Area => {
  if (roadKm(hub, at) < NEAR_KM) return "near";
  const north = at.lat - hub.lat;
  const east = (at.lng - hub.lng) * Math.cos((hub.lat * Math.PI) / 180);
  if (Math.abs(north) >= Math.abs(east)) return north >= 0 ? "N" : "S";
  return east >= 0 ? "E" : "W";
};

export const areasOf = (hub: LatLng, stops: Pick<Stop, "at">[]): Areas => {
  const out: Areas = {};
  for (const s of stops) {
    const a = areaOf(hub, s.at);
    out[a] = (out[a] ?? 0) + 1;
  }
  return out;
};

const AT_HUB = { backKm: 0, backMin: 0, loaded: [], second: false };
const tripOf = (hub: LatLng, stops: Stop[], at: number) => routeOf(hub, stops, { id: "", room: stops.length, ...AT_HUB }, at);

export const factsOf = (hub: LatLng, stops: Stop[], at: number): LoadFacts => {
  const areas = areasOf(hub, stops);
  const big = AREAS.filter((a) => a !== "near" && stops.length > 0 && (areas[a] ?? 0) >= stops.length * SHARE);
  return { count: stops.length, km: tripOf(hub, stops, at).km, areas, spread: big.length >= 2 };
};

/** `usual`: how many parcels this driver normally takes at once, when that is known. */
export const checkReason = (r: Refusal, f: LoadFacts, usual: number | null, room: number): Verdict => {
  if (r.reason === "many") return f.count > (usual ?? room / 2) ? "confirmed" : f.spread ? "spread" : "unclear";
  if (r.reason === "far") return f.spread ? "spread" : "confirmed";
  return r.reason === "other" ? "unclear" : "confirmed";
};

export const limitOf = (r: Refusal, f: Pick<LoadFacts, "count" | "km">, verdict: Verdict): Limit => {
  const either = verdict === "spread" ? { orOneWay: true as const } : {};
  switch (r.reason) {
    case "many":
      return { max: Math.max(1, r.value ?? Math.floor(f.count / 2)), ...either };
    case "far":
      return { maxKm: f.km * FAR_PART, ...either };
    case "later":
      return { from: r.at + (r.value ?? LATER_MIN[1]) * 60_000 };
    case "direction":
      return r.area ? { area: r.area } : {};
    case "off":
      return { out: true };
    default:
      return {};
  }
};

const inArea = (areas: Areas, area: Area) => AREAS.every((a) => a === area || a === "near" || !areas[a]);
const oneWay = (areas: Areas) => AREAS.filter((a) => a !== "near" && areas[a]).length <= 1;

export const suits = (l: Limit | undefined, f: LoadFacts, at: number): boolean =>
  !l ||
  (!l.out &&
    (l.from === undefined || at >= l.from) &&
    ((l.orOneWay && oneWay(f.areas)) ||
      ((l.max === undefined || f.count <= l.max) && (l.maxKm === undefined || f.km <= l.maxKm))) &&
    (l.area === undefined || inArea(f.areas, l.area)));

export type Person = { id: string; courier: Courier; limit?: Limit };
export type Fit = { loads: { driverId: string; stops: Stop[]; km: number; late: number }[]; left: Stop[]; km: number };

/**
 * Loads these people would take, the largest first. `areas`: one direction each;
 * `smaller`: as many, and as far, as they said. Everything given `suits` its person.
 */
export const fitLoads = (hub: LatLng, stops: Stop[], people: Person[], how: "smaller" | "areas", at: number): Fit => {
  const free = people.filter((p) => p.courier.room > 0 && !p.limit?.out && (p.limit?.from ?? 0) <= at);
  const loads: Fit["loads"] = [];
  let left = [...stops];
  const best = (p: Person) => {
    const free = how === "areas" && p.limit?.orOneWay;
    const max = Math.min(p.courier.room, free ? Infinity : (p.limit?.max ?? Infinity));
    const maxKm = free ? Infinity : (p.limit?.maxKm ?? Infinity);
    const ways: (Area | null)[] = p.limit?.area ? [p.limit.area] : how === "areas" ? [...AREAS] : [null];
    let top: { stops: Stop[]; km: number; late: number } | null = null;
    for (const way of ways) {
      const open = way ? left.filter((s) => [way, "near"].includes(areaOf(hub, s.at))) : left;
      const tried = new Set<string>();
      for (const seed of open) {
        const mine: Stop[] = [];
        let km = 0;
        for (const s of [...open].sort((a, b) => roadKm(seed.at, a.at) - roadKm(seed.at, b.at) || (a.id < b.id ? -1 : 1))) {
          if (mine.length >= max) break;
          const more = maxKm === Infinity ? 0 : tripOf(hub, [...mine, s], at).km;
          if (more > maxKm) continue;
          mine.push(s);
          km = more;
        }
        const key = mine.map((s) => s.id).sort().join();
        if (mine.length === 0 || mine.length < (top?.stops.length ?? 0) || tried.has(key)) continue;
        tried.add(key);
        const trip = routeOf(hub, mine, p.courier, at);
        km = trip.km;
        if (!top || mine.length > top.stops.length || km < top.km) top = { stops: mine, km, late: trip.lateIds.length };
      }
    }
    return top;
  };
  while (free.length > 0 && left.length > 0) {
    const found = free.flatMap((p) => { const b = best(p); return b ? [{ p, ...b }] : []; });
    // Whoever goes one way only picks first: the others can take any other way.
    found.sort((a, b) => Number(!!b.p.limit?.area) - Number(!!a.p.limit?.area) || b.stops.length - a.stops.length || a.km - b.km || (a.p.id < b.p.id ? -1 : 1));
    const pick = found[0];
    if (!pick) break;
    free.splice(free.indexOf(pick.p), 1);
    left = left.filter((s) => !pick.stops.includes(s));
    loads.push({ driverId: pick.p.id, stops: pick.stops, km: pick.km, late: pick.late });
  }
  return { loads, left, km: loads.reduce((n, l) => n + l.km, 0) };
};
