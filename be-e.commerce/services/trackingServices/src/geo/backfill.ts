import { and, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema";
import { hubLinks, hubs } from "../db/schema";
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
 * Run the backfill now and again every `delayMs` while rows are missing (OSRM needs ~30 s to load),
 * at most `maxTries` times. Returns a function that cancels any pending retry.
 */
export function startBackfillRetry(
  run: () => Promise<BackfillResult>,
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
      .then(({ stored, missing }) => {
        console.log(`[tracking] stored ${stored} road polylines, ${missing} still missing`);
        if (missing > 0) again(attempt);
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
