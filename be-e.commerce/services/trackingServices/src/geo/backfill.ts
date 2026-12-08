import { and, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../db/schema";
import { hubLinks, hubs } from "../db/schema";
import { routePolyline } from "./osrm";

type Db = NodePgDatabase<typeof schema>;

/** Store an OSRM road polyline on every road link that has none; returns how many were stored. */
export async function backfillLinkPolylines(db: Db): Promise<number> {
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
    const route = await routePolyline(row.from, row.to);
    if (!route) {
      console.warn(`[tracking] no OSRM route for link ${row.id}`);
      continue;
    }
    await db.update(hubLinks).set({ polyline: route.polyline }).where(eq(hubLinks.id, row.id));
    stored++;
  }
  return stored;
}
