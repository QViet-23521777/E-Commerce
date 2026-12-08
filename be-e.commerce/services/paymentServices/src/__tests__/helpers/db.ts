process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://ecommerce:ecommerce@localhost:5433/payment_test";
// The service has no .env; getMomoPartnerCode() throws without these, even in mock mode.
process.env.MOMO_MOCK ??= "true";
process.env.MOMO_PARTNER_CODE ??= "TESTMOMO";
process.env.VNPAY_TMN_CODE ??= "TESTTMN";
process.env.VNPAY_HASH_SECRET ??= "test-secret";
process.env.INTERNAL_SECRET ??= "test-secret";

import { sql } from "drizzle-orm";
import { closeDb, getDb } from "../../db/client";
import { runMigrations } from "../../db/migrate";

export const PAYMENT_TABLES = ["payment_items", "payments", "points_transactions", "wallets", "outbox"];

export const setupTestDb = () => runMigrations();

export const resetTables = (...tables: string[]) =>
  getDb().execute(
    sql.raw(`TRUNCATE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`),
  );

export const teardownTestDb = closeDb;
