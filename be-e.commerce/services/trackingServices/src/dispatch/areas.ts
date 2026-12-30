import { asc, eq, and } from "drizzle-orm";
import { getDb } from "../db/client";
import { hubs, shippers } from "../db/schema";
import { haversineKm } from "../gps/location";
import { ScanError } from "../services/shipments";
import { pinFinder } from "../services/shippers";
import { heldLegs, type DriverRow } from "./drivers";
import type { Db, Tx } from "./log";

// Which hubs a driver may ask to move to. Whatever they still carry has to end
// in the area they move to, so no parcel is left behind by the move.

export type Areas = {
  options: { code: string; name: string }[];
  /** Parcels still to finish. */
  held: number;
  /** Why nothing can be chosen while parcels are held. */
  blocked: "several_areas" | "own_area" | "unknown_place" | null;
  /** Their hub would have no shipper left. */
  lastShipper: boolean;
};

export const areasFor = async (db: Db | Tx, driver: DriverRow): Promise<Areas> => {
  const all = await db.select().from(hubs).where(and(eq(hubs.type, "delivery"), eq(hubs.country, "VN"))).orderBy(asc(hubs.name));
  const held = await heldLegs(db, [driver.userId]);
  const own = await db.select({ id: shippers.userId }).from(shippers).where(and(eq(shippers.hubId, driver.hubId), eq(shippers.kind, "shipper")));
  const result = (options: typeof all, blocked: Areas["blocked"]): Areas => ({
    options: options.map((h) => ({ code: h.code, name: h.name })),
    held: held.length,
    blocked,
    lastShipper: driver.kind === "shipper" && own.length === 1 && all.some((h) => h.id === driver.hubId),
  });
  if (held.length === 0) return result(all.filter((h) => h.id !== driver.hubId), null);

  const pinOf = await pinFinder(db);
  const ends = new Set<string | null>();
  for (const { leg, shipment } of held) {
    if (leg.mode !== "last_mile") {
      ends.add(leg.toHubId);
      continue;
    }
    const pin = pinOf(shipment);
    const near = pin && all.map((h) => ({ id: h.id, km: haversineKm(pin, h) })).sort((a, b) => a.km - b.km)[0];
    ends.add(near ? near.id : null);
  }
  if (ends.has(null)) return result([], "unknown_place");
  if (ends.size > 1) return result([], "several_areas");
  const [end] = ends;
  if (end === driver.hubId) return result([], "own_area");
  const to = all.filter((h) => h.id === end);
  // On the way to a hub that does not deliver: nobody can be moved there.
  return to.length > 0 ? result(to, null) : result([], "unknown_place");
};

export const areasOf = async (userId: string): Promise<Areas> => {
  const [driver] = await getDb().select().from(shippers).where(eq(shippers.userId, userId));
  if (!driver) throw new ScanError(403, "Bạn không còn là shipper của kho");
  return areasFor(getDb(), driver);
};
