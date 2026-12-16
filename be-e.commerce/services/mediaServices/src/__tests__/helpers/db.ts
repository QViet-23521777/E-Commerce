process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://ecommerce:ecommerce@localhost:5433/media_test";

import { sql } from "drizzle-orm";
import { closeDb, getDb } from "../../db/client";
import { runMigrations } from "../../db/migrate";

export const setupTestDb = () => runMigrations();

export const resetTables = (...tables: string[]) =>
  getDb().execute(
    sql.raw(`TRUNCATE ${tables.map((t) => `"${t}"`).join(", ")} RESTART IDENTITY CASCADE`),
  );

export const teardownTestDb = closeDb;

// Tests must never reach a real promotion-service: default to a client that accepts everything.
import { setPromotionClient } from "../../live/promotion";
setPromotionClient({ createVoucher: async () => "LIVETEST00", setActive: async () => {} });

// ...nor a real LiveKit server: ending a session closes its room through this no-op client.
import { setRoomClient } from "../../live/livekit";
setRoomClient({ deleteRoom: async () => {} });
