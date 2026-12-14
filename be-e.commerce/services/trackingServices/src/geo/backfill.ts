import { and, eq, isNotNull, isNull, notInArray, or, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema";
import { hubLinks, hubs, shipmentLegs, shipments } from "../db/schema";
import { routePolyline } from "./osrm";

type Db = NodePgDatabase<typeof schema>;

export type BackfillResult = { stored: number; missing: number };

/** Store an OSRM road polyline on every road link that has none; `missing` counts the rows that could not be filled. */
export async function backfillLinkPolylines(db: Db): Promise<BackfillResult> {
  const a = alias(hubs, "a");
  const b = alias(hubs, "b");
  const rows = await db
    .select({
      id: hubLinks.id,
      from: { lat: a.lat, lng: a.lng },
      to: { lat: b.lat, lng: b.lng },
    })
    .from(hubLinks)
    .innerJoin(a, eq(a.id, hubLinks.fromHubId))
    .innerJoin(b, eq(b.id, hubLinks.toHubId))
    .where(
      and(
        eq(hubLinks.mode, "road"),
        isNull(hubLinks.polyline),
        eq(a.country, "VN"),
        eq(b.country, "VN"),
      ),
    );

  let stored = 0;
  for (const row of rows) {
    try {
      const route = await routePolyline(row.from, row.to);
      if (!route) {
        console.warn(`[tracking] no OSRM route for link ${row.id}`);
        continue;
      }
      await db.update(hubLinks).set({ polyline: route.polyline }).where(eq(hubLinks.id, row.id));
      stored++;
    } catch (err) {
      console.error(`[tracking] could not store polyline for link ${row.id}:`, (err as Error).message);
    }
  }
  return { stored, missing: rows.length - stored };
}

/**
 * Store an OSRM road polyline on every open last-mile leg that has none: a VN delivery hub,
 * a real buyer pin (the destination differs from the hub's own coordinates) and a shipment
 * not yet delivered or cancelled. Orders created while OSRM was down are filled in here.
 */
export async function backfillLastMilePolylines(db: Db): Promise<BackfillResult> {
  const rows = await db
    .select({
      id: shipmentLegs.id,
      from: { lat: hubs.lat, lng: hubs.lng },
      destLat: shipments.destLat,
      destLng: shipments.destLng,
    })
    .from(shipmentLegs)
    .innerJoin(shipments, eq(shipments.id, shipmentLegs.shipmentId))
    .innerJoin(hubs, eq(hubs.id, shipmentLegs.fromHubId))
    .where(
      and(
        eq(shipmentLegs.mode, "last_mile"),
        isNull(shipmentLegs.polyline),
        eq(hubs.country, "VN"),
        notInArray(shipments.status, ["delivered", "cancelled"]),
        isNotNull(shipments.destLat),
        isNotNull(shipments.destLng),
        or(ne(shipments.destLat, hubs.lat), ne(shipments.destLng, hubs.lng)),
      ),
    );

  let stored = 0;
  for (const row of rows) {
    try {
      const route = await routePolyline(row.from, { lat: row.destLat!, lng: row.destLng! });
      if (!route) {
        console.warn(`[tracking] no OSRM route for last-mile leg ${row.id}`);
        continue;
      }
      // IS NULL: a concurrent create may have stored its own polyline meanwhile.
      const res = await db
        .update(shipmentLegs)
        .set({ polyline: route.polyline })
        .where(and(eq(shipmentLegs.id, row.id), isNull(shipmentLegs.polyline)));
      if (res.rowCount) stored++;
    } catch (err) {
      console.error(`[tracking] could not store polyline for last-mile leg ${row.id}:`, (err as Error).message);
    }
  }
  return { stored, missing: rows.length - stored };
}

let backfillInFlight = false;

/** Run `run` unless another guarded run is still pending (boot retry and hourly sweep must not overlap). */
export async function guardedBackfill(run: () => Promise<BackfillResult>): Promise<BackfillResult | "skipped"> {
  if (backfillInFlight) return "skipped";
  backfillInFlight = true;
  try {
    const result = await run();
    if (result.stored > 0 || result.missing > 0) {
      console.log(`[tracking] stored ${result.stored} road polylines, ${result.missing} still missing`);
    }
    return result;
  } finally {
    backfillInFlight = false;
  }
}

/**
 * Run the backfill now and again every `delayMs` while rows are missing (OSRM needs ~30 s to load),
 * at most `maxTries` times. Returns a function that cancels any pending retry.
 */
export function startBackfillRetry(
  run: () => Promise<BackfillResult | "skipped">,
  { delayMs = 30_000, maxTries = 20 }: { delayMs?: number; maxTries?: number } = {},
): () => void {
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  const again = (attempt: number) => {
    if (stopped || attempt >= maxTries) return;
    timer = setTimeout(() => attempt1(attempt + 1), delayMs);
  };
  const attempt1 = (attempt: number): void => {
    run()
      .then((result) => {
        // A skipped run (another is pending) is retried like a run with rows still missing.
        if (result === "skipped" || result.missing > 0) again(attempt);
      })
      .catch((err) => {
        console.error("[tracking] polyline backfill failed:", err);
        again(attempt);
      });
  };
  attempt1(1);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
