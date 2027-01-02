process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://ecommerce:ecommerce@localhost:5433/tracking_test";

import { sql } from "drizzle-orm";
import { closeDb, getDb } from "../../db/client";
import { runMigrations } from "../../db/migrate";
import { setOsrmFetch } from "../../geo/osrm";

export const setupTestDb = () => {
  // Parcels are ready at once unless a test is about hubs taking in a delivery.
  process.env.DISPATCH_SETTLE_SEC ??= "0";
  // Every suite is offline unless a test installs its own fetch stub.
  setOsrmFetch(async () => {
    throw new Error("OSRM is offline in tests");
  });
  return runMigrations();
};

export const resetTables = (...tables: string[]) =>
  getDb().execute(
    sql.raw(`TRUNCATE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`),
  );

export const teardownTestDb = closeDb;
