export type LatLng = { lat: number; lng: number };
export type RoadRoute = { polyline: string; distanceKm: number; durationMin: number };
/** Metres and seconds, for someone following the road now. */
export type DrivingRoute = { polyline: string; distanceM: number; durationS: number };

const TIMEOUT_MS = 3000;

let fetchImpl: typeof fetch | null = null;

/** Test hook: replace fetch (null restores the real one). */
export const setOsrmFetch = (fn: typeof fetch | null) => {
  fetchImpl = fn;
};

/** Asks the self-hosted OSRM; null whenever it is unavailable. "full" keeps every bend of the road. */
export async function drivingRoute(
  from: LatLng,
  to: LatLng,
  overview: "full" | "simplified" = "full",
): Promise<DrivingRoute | null> {
  const base = process.env.OSRM_URL;
  if (!base) return null;
  const url =
    `${base.replace(/\/+$/, "")}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}` +
    `?overview=${overview}&geometries=polyline`;
  try {
    const res = await (fetchImpl ?? fetch)(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status !== 200) return null;
    const body = (await res.json()) as {
      code?: string;
      routes?: { geometry?: string; distance?: number; duration?: number }[];
    };
    const route = body.routes?.[0];
    if (body.code !== "Ok" || !route?.geometry) return null;
    return {
      polyline: route.geometry,
      distanceM: Math.round(route.distance ?? 0),
      durationS: Math.round(route.duration ?? 0),
    };
  } catch {
    return null;
  }
}

/** Road route between two points in km and minutes; null whenever OSRM is unavailable. */
export async function routePolyline(from: LatLng, to: LatLng): Promise<RoadRoute | null> {
  const r = await drivingRoute(from, to, "simplified");
  return r && { polyline: r.polyline, distanceKm: Math.round(r.distanceM / 1000), durationMin: Math.round(r.durationS / 60) };
}
