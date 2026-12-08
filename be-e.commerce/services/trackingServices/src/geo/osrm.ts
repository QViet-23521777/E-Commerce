export type LatLng = { lat: number; lng: number };
export type RoadRoute = { polyline: string; distanceKm: number; durationMin: number };

const TIMEOUT_MS = 3000;

let fetchImpl: typeof fetch | null = null;

/** Test hook: replace fetch (null restores the real one). */
export const setOsrmFetch = (fn: typeof fetch | null) => {
  fetchImpl = fn;
};

/** Road route between two points from a self-hosted OSRM; null whenever it is unavailable. */
export async function routePolyline(from: LatLng, to: LatLng): Promise<RoadRoute | null> {
  const base = process.env.OSRM_URL;
  if (!base) return null;
  const url =
    `${base.replace(/\/+$/, "")}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}` +
    `?overview=simplified&geometries=polyline`;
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
      distanceKm: Math.round((route.distance ?? 0) / 1000),
      durationMin: Math.round((route.duration ?? 0) / 60),
    };
  } catch {
    return null;
  }
}
