import { inArray } from "drizzle-orm";
import { hubs, shipmentLegs, shipments, shippers } from "../db/schema";
import type { LatLng } from "../geo/osrm";
import { pinFinder } from "../services/shippers";
import { driverLocations, heldLegs } from "./drivers";
import type { Db, Tx } from "./log";
import { KM_PER_MIN, STOP_MIN, roadKm } from "./planner";

// How long a driver still needs for each parcel they have: what they carry now
// first, nearest after nearest, then what still lies at the hub. Rough on
// purpose: it only says how long to wait before calling someone late.

/** How far a door is taken to be when its place is not known. */
const UNKNOWN_KM = 5;

type Shipment = typeof shipments.$inferSelect;
type Leg = typeof shipmentLegs.$inferSelect;
export type Held = { orderId: string; kind: "pickup" | "transfer" | "last_mile"; /** Not picked up yet. */ pending: boolean; goal: LatLng | null; from: LatLng | null; to: LatLng | null; plannedMin: number; /** Minutes on the road so far. */ goneMin: number | null };

const driveMin = (a: LatLng, b: LatLng) => roadKm(a, b) / KM_PER_MIN;

/** Minutes until each parcel is where it should be. `at`: the driver, or null when nobody knows; `home`: where they load. */
export const minutesLeft = (held: Held[], at: LatLng | null, home: LatLng): Map<string, number> => {
  const out = new Map<string, number>();
  let here = at ?? home;
  let min = 0;
  const doors = (all: Held[]) => {
    const left = all.filter((h) => h.goal);
    while (left.length > 0) {
      left.sort((a, b) => roadKm(here, a.goal!) - roadKm(here, b.goal!) || (a.orderId < b.orderId ? -1 : 1));
      const next = left.shift()!;
      min += driveMin(here, next.goal!) + STOP_MIN;
      here = next.goal!;
      out.set(next.orderId, min);
    }
    for (const h of all.filter((x) => !x.goal)) {
      min += UNKNOWN_KM / KM_PER_MIN + STOP_MIN;
      out.set(h.orderId, min);
    }
  };
  const toBuyers = held.filter((h) => h.kind === "last_mile");
  doors(toBuyers.filter((h) => !h.pending));
  const waiting = toBuyers.filter((h) => h.pending);
  if (waiting.length > 0) {
    min += driveMin(here, home);
    here = home;
    doors(waiting);
  }
  // Parcels for a hub: the drive there, at the pace the route was planned for.
  for (const h of held.filter((x) => x.kind !== "last_mile")) {
    const to = h.to ?? home;
    if (h.kind === "pickup") {
      const shop = h.pending ? h.goal : null;
      out.set(h.orderId, shop ? (at ? driveMin(at, shop) : 0) + STOP_MIN + driveMin(shop, to) : at ? driveMin(at, to) : h.plannedMin);
    } else if (h.pending) {
      out.set(h.orderId, (at && h.from ? driveMin(at, h.from) : 0) + h.plannedMin);
    } else {
      const whole = h.from ? roadKm(h.from, to) : 0;
      const part = at && whole > 0 ? Math.min(1, roadKm(at, to) / whole) : null;
      out.set(h.orderId, part !== null ? part * h.plannedMin : Math.max(0, h.plannedMin - (h.goneMin ?? 0)));
    }
  }
  return new Map([...out].map(([id, m]) => [id, Math.ceil(m)]));
};

const kindOf = (leg: Leg): Held["kind"] => (leg.mode === "last_mile" ? "last_mile" : leg.fromHubId === null ? "pickup" : "transfer");

/** The same for these drivers, read from the database; keyed by driver and order. */
export const minutesLeftFor = async (db: Db | Tx, driverIds: string[], when: Date): Promise<Map<string, number>> => {
  const out = new Map<string, number>();
  if (driverIds.length === 0) return out;
  const places = new Map((await db.select().from(hubs)).map((h) => [h.id, h]));
  const drivers = await db.select().from(shippers).where(inArray(shippers.userId, driverIds));
  const held = await heldLegs(db, driverIds);
  const at = await driverLocations(driverIds);
  const pin = await pinFinder(db);
  const shop = (s: Shipment) => (s.originLat !== null && s.originLng !== null ? { lat: s.originLat, lng: s.originLng } : null);
  for (const d of drivers) {
    const mine = held.filter((h) => h.leg.carrierId === d.userId);
    const items = mine.map(({ leg, shipment: s }): Held => ({
      orderId: s.orderId,
      kind: kindOf(leg),
      pending: leg.status === "pending",
      goal: kindOf(leg) === "last_mile" ? pin(s) : shop(s),
      from: places.get(leg.fromHubId ?? "") ?? null,
      to: places.get(leg.toHubId ?? "") ?? null,
      plannedMin: leg.plannedMin,
      goneMin: leg.departedAt ? (when.getTime() - leg.departedAt.getTime()) / 60_000 : null,
    }));
    // A borrowed shipper loads at the hub they help.
    const home = places.get(mine.find((h) => h.leg.mode === "last_mile")?.leg.fromHubId ?? d.hubId)!;
    for (const [orderId, min] of minutesLeft(items, at.get(d.userId) ?? null, home)) out.set(`${d.userId}|${orderId}`, min);
  }
  return out;
};
