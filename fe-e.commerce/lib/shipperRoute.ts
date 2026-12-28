// Where the shipper's map should lead, as pure functions: unit-tested with `node --test`.
import { haversine, toLatLng, type GeoPoint } from "./geo.ts";

export interface RouteJob {
  orderId: string;
  dest: GeoPoint | null;
}

export interface RouteParcel {
  from: string;
  to: string;
  handedOver: boolean;
}

export type RouteTarget =
  | { kind: "stop"; orderId: string; at: GeoPoint }
  | { kind: "hub"; at: GeoPoint }
  | null;

/** A new road is asked for only after moving this far. */
export const REROUTE_M = 100;

/**
 * The stop picked on the list, else the one being delivered, else the first.
 * With nothing out for delivery: the shipper's hub, when a load waits there or
 * is on its way there.
 */
export function routeTarget(
  jobs: RouteJob[],
  pickedId: string | null,
  activeId: string | null,
  parcels: RouteParcel[],
  hub: { name: string; lat?: number; lng?: number },
): RouteTarget {
  const job =
    jobs.find((j) => j.orderId === pickedId) ?? jobs.find((j) => j.orderId === activeId) ?? jobs[0];
  if (job) return job.dest ? { kind: "stop", orderId: job.orderId, at: job.dest } : null;
  if (hub.lat === undefined || hub.lng === undefined) return null;
  const toHub = parcels.some((p) => (p.handedOver ? p.to : p.from) === hub.name);
  return toHub ? { kind: "hub", at: { lat: hub.lat, lng: hub.lng } } : null;
}

export const targetKey = (t: RouteTarget): string => (!t ? "" : t.kind === "hub" ? "hub" : t.orderId);

/** Keeps the old starting point until the shipper has really moved. */
export function routeOrigin(prev: GeoPoint | null, now: GeoPoint): GeoPoint {
  return prev && straightMeters(prev, now) < REROUTE_M ? prev : now;
}

export const straightMeters = (a: GeoPoint, b: GeoPoint): number => haversine(toLatLng(a), toLatLng(b));

/** "350 m" under a kilometre, else "3,2 km", in the reader's language. */
export function distanceText(meters: number, locale: string): string {
  const near = meters < 995;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: near ? "meter" : "kilometer",
    maximumFractionDigits: near ? 0 : 1,
  }).format(near ? Math.round(meters / 10) * 10 : meters / 1000);
}
