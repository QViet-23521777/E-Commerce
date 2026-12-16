process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://ecommerce:ecommerce@localhost:5433/ecommerce_users_test";
// JwtService reads these when it is imported, so set them before any import.
process.env.JWT_SECRET ??= "test-secret";
process.env.JWT_REFRESH_SECRET ??= "test-refresh";

import { sql } from "drizzle-orm";
import { closeDb, getDb } from "../../db/client";
import { runMigrations } from "../../db/migrate";

export const USER_TABLES = [
  "admin_invites",
  "role_permissions",
  "roles",
  "user_profiles",
  "user_wishlist",
  "users",
];

export const setupTestDb = () => runMigrations();

export const resetTables = (...tables: string[]) =>
  getDb().execute(
    sql.raw(`TRUNCATE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`),
  );

export const teardownTestDb = closeDb;
