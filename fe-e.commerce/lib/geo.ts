// Pure geometry for the shipment map. No React, no Leaflet: unit-tested with
// `node --test`. The backend sends points as `{lat, lng}`; the map works in
// `[lat, lng]` tuples (Leaflet's LatLngTuple), converted here.
import polyline from "@mapbox/polyline";

export type LatLng = [number, number];

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** The parts of a tracking leg the geometry needs (TrackingLeg satisfies it). */
export interface GeoLeg {
  seq: number;
  mode: string;
  status: string;
  plannedMin: number;
  departedAt: string | null;
  fromPoint: GeoPoint | null;
  toPoint: GeoPoint | null;
  shape: "path" | "straight" | "arc";
  polyline: string | null;
}

/** The parts of a tracking view the geometry needs (TrackingView satisfies it). */
export interface GeoView {
  status: string;
  currentLegSeq: number;
  speed: number;
  lastLocation: { lat: number; lng: number; at: string } | null;
  legs: GeoLeg[];
}

export interface Dot {
  at: LatLng;
  kind: "estimate" | "gps" | "hub";
}

const ARC_POINTS = 32;
const ARC_BEND = 0.2;
const MAX_RATIO = 0.95;

export const toLatLng = (p: GeoPoint): LatLng => [p.lat, p.lng];

function arc(a: LatLng, b: LatLng): LatLng[] {
  // Control point: the chord's midpoint pushed sideways by 20% of its length.
  const dLat = b[0] - a[0];
  const dLng = b[1] - a[1];
  const c: LatLng = [(a[0] + b[0]) / 2 - dLng * ARC_BEND, (a[1] + b[1]) / 2 + dLat * ARC_BEND];
  const out: LatLng[] = [];
  for (let i = 0; i < ARC_POINTS; i++) {
    const t = i / (ARC_POINTS - 1);
    const u = 1 - t;
    out.push([
      u * u * a[0] + 2 * u * t * c[0] + t * t * b[0],
      u * u * a[1] + 2 * u * t * c[1] + t * t * b[1],
    ]);
  }
  return out;
}

/** The points to draw for a leg; [] when either end is unknown. */
export function legPoints(leg: GeoLeg): LatLng[] {
  if (!leg.fromPoint || !leg.toPoint) return [];
  const a = toLatLng(leg.fromPoint);
  const b = toLatLng(leg.toPoint);
  if (leg.shape === "path" && leg.polyline) {
    try {
      const pts = polyline.decode(leg.polyline) as LatLng[];
      if (pts.length >= 2) return pts;
    } catch {
      // A broken polyline falls back to a straight line.
    }
    return [a, b];
  }
  if (leg.shape === "arc") return arc(a, b);
  return [a, b];
}

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversine(a: LatLng, b: LatLng): number {
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The point at `ratio` (0..1) of the line's cumulative Haversine length. */
export function pointAlong(points: LatLng[], ratio: number): LatLng | null {
  if (points.length === 0) return null;
  if (points.length === 1) return points[0];
  const r = Math.min(1, Math.max(0, ratio));
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const d = haversine(points[i - 1], points[i]);
    seg.push(d);
    total += d;
  }
  if (total === 0) return points[0];
  let left = r * total;
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i] || i === seg.length - 1) {
      const t = seg[i] === 0 ? 0 : Math.min(1, left / seg[i]);
      const a = points[i];
      const b = points[i + 1];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    left -= seg[i];
  }
  return points[points.length - 1];
}

/** clamp(((now − departedAt) × speed) / (plannedMin × 60 000), 0, 0.95). */
export function estimateRatio(
  departedAt: string,
  plannedMin: number,
  speed: number,
  now: number,
): number {
  const dep = Date.parse(departedAt);
  if (!Number.isFinite(dep) || plannedMin <= 0) return 0;
  const r = ((now - dep) * speed) / (plannedMin * 60_000);
  if (!Number.isFinite(r)) return 0;
  return Math.min(MAX_RATIO, Math.max(0, r));
}

/** Where to draw the parcel now, or null when there is nothing to show. */
export function currentDot(view: GeoView, now: number): Dot | null {
  const { status, legs } = view;
  if (status === "cancelled" || legs.length === 0) return null;

  if (status === "out_for_delivery" && view.lastLocation) {
    return { at: [view.lastLocation.lat, view.lastLocation.lng], kind: "gps" };
  }

  const hub = (p: GeoPoint | null): Dot | null => (p ? { at: toLatLng(p), kind: "hub" } : null);
  const first = legs[0];

  // Without a real position it stays at the hub it left: a guessed dot on the way
  // to the buyer would look like the shipper.
  if (status === "out_for_delivery") return hub(legs[legs.length - 1].fromPoint);

  if (status === "delivered") return hub(legs[legs.length - 1].toPoint);
  if (status === "created") return hub(first.toPoint);

  const cur = legs.find((l) => l.seq === view.currentLegSeq) ?? first;

  // At a hub or held in customs: the current leg has arrived at its end.
  if (status === "at_hub" || status === "in_customs") return hub(cur.toPoint);

  if (cur.status === "in_transit") {
    // The first leg (seller → pickup hub) has no known start: show the pickup hub.
    if (!cur.fromPoint) return hub(cur.toPoint);
    if (cur.departedAt) {
      const at = pointAlong(legPoints(cur), estimateRatio(cur.departedAt, cur.plannedMin, view.speed, now));
      if (at) return { at, kind: "estimate" };
    }
    return hub(cur.fromPoint);
  }
  if (cur.status === "done") return hub(cur.toPoint);
  return hub(cur.fromPoint ?? cur.toPoint);
}

export const HCM_CENTER: LatLng = [10.7769, 106.7009];
export const HANOI_CENTER: LatLng = [21.0278, 105.8342];

/** Lowercase, no diacritics ("Hà Nội" → "ha noi"). */
export function normalizeText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

/** Where the checkout pin starts when nothing is saved: Hà Nội or HCM by city text. */
export function defaultPinCenter(city: string | undefined): LatLng {
  const n = normalizeText(city ?? "");
  // i18n-ignore normalized place names, not shown
  return n.includes("ha noi") || n.includes("hanoi") ? HANOI_CENTER : HCM_CENTER;
}
