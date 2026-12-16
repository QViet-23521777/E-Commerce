/**
 * Gives the sample accounts of userServices' seedStaffAccounts their hubs. Reads
 * that script's JSON from stdin; see its header for the command. Sample drivers
 * accept offers by themselves until someone signs in and uses their duty switch.
 *
 * Safe to run again: anyone who already has a job keeps it exactly as it is.
 */
import "dotenv/config";
import fs from "fs";
import { sql } from "drizzle-orm";
import { closeDb, getDb } from "../db/client";
import { hubStaff, hubs, shippers } from "../db/schema";
import { DEFAULT_CAPACITY } from "../dispatch/config";
import { nextCode } from "../dispatch/drivers";

export type StaffManifestEntry = {
  userId: string;
  role: "hub_staff" | "shipper";
  kind?: "shipper" | "truck";
  hubCode: string;
};

const VEHICLE = { shipper: "Xe máy", truck: "Xe tải" } as const;
/** Made-up but plausible, and the same on every run. */
const plateFor = (kind: "shipper" | "truck", i: number): string =>
  kind === "truck" ? `51C-${100 + i}.${String((i * 37) % 100).padStart(2, "0")}` : `59X1-${100 + i}.${String((i * 53) % 100).padStart(2, "0")}`;

const isEntry = (e: unknown): e is StaffManifestEntry => {
  const x = e as StaffManifestEntry | null;
  return (
    typeof x?.userId === "string" &&
    x.userId.length > 0 &&
    typeof x.hubCode === "string" &&
    (x.role === "hub_staff" || (x.role === "shipper" && (x.kind === "shipper" || x.kind === "truck")))
  );
};

export const seedDrivers = async (manifest: StaffManifestEntry[]): Promise<{ staff: number; drivers: number }> => {
  if (!Array.isArray(manifest) || manifest.length === 0 || !manifest.every(isEntry)) {
    throw new Error("The list of accounts is empty or malformed");
  }
  return getDb().transaction(async (tx) => {
    const hubIds = new Map((await tx.select({ id: hubs.id, code: hubs.code }).from(hubs)).map((h) => [h.code, h.id]));
    const unknown = manifest.find((e) => !hubIds.has(e.hubCode));
    if (unknown) throw new Error(`Unknown hub ${unknown.hubCode}`);
    const result = { staff: 0, drivers: 0 };
    for (const [i, e] of manifest.entries()) {
      const hubId = hubIds.get(e.hubCode)!;
      if (e.role === "hub_staff") {
        const added = await tx.insert(hubStaff).values({ userId: e.userId, hubId }).onConflictDoNothing().returning();
        result.staff += added.length;
        continue;
      }
      const kind = e.kind!;
      const added = await tx
        .insert(shippers)
        .values({
          userId: e.userId,
          hubId,
          kind,
          code: await nextCode(tx, kind),
          plate: plateFor(kind, i),
          vehicleType: VEHICLE[kind],
          capacity: DEFAULT_CAPACITY[kind],
          onDuty: true,
          autoAccept: true,
        })
        .onConflictDoNothing({ target: shippers.userId })
        .returning();
      result.drivers += added.length;
    }
    return result;
  });
};

/** Hubs where nobody at all could carry a parcel. Must be empty before REQUIRE_CARRIER is turned on. */
export const hubsWithoutCarrier = async (): Promise<string[]> =>
  (
    await getDb().execute<{ code: string }>(
      sql`SELECT code FROM hubs h WHERE NOT EXISTS (SELECT 1 FROM shippers s WHERE s.hub_id = h.id) ORDER BY code`,
    )
  ).rows.map((r) => r.code);

/** Delivery hubs where parcels for buyers wait until a real shipper turns duty on. */
export const hubsWithoutShipperOnDuty = async (): Promise<string[]> =>
  (
    await getDb().execute<{ code: string }>(sql`
      SELECT code FROM hubs h WHERE h.type = 'delivery' AND NOT EXISTS (
        SELECT 1 FROM shippers s WHERE s.hub_id = h.id AND s.kind = 'shipper' AND s.on_duty) ORDER BY code`)
  ).rows.map((r) => r.code);

const main = async () => {
  const result = await seedDrivers(JSON.parse(fs.readFileSync(0, "utf8")));
  console.log(`[seedDrivers] added ${result.staff} hub staff and ${result.drivers} drivers`);
  console.log(`[seedDrivers] hubs without any carrier: ${(await hubsWithoutCarrier()).join(", ") || "none"}`);
  console.log(`[seedDrivers] delivery hubs waiting for a shipper to go on duty: ${(await hubsWithoutShipperOnDuty()).join(", ") || "none"}`);
};

if (require.main === module) {
  main()
    .catch((e) => {
      console.error("[seedDrivers] failed:", (e as Error).message);
      process.exitCode = 1;
    })
    .finally(closeDb);
}
