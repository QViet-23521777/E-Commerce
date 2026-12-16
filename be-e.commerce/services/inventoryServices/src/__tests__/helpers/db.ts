process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://ecommerce:ecommerce@localhost:5433/ecommerce_inventory_test";

import { sql } from "drizzle-orm";
import { closeDb, getDb } from "../../db/client";
import { runMigrations } from "../../db/migrate";

export const INVENTORY_TABLES = ["inventories", "product_reviews", "products"];

export const setupTestDb = () => runMigrations();

export const resetTables = (...tables: string[]) =>
  getDb().execute(
    sql.raw(`TRUNCATE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`),
  );

export const teardownTestDb = closeDb;
