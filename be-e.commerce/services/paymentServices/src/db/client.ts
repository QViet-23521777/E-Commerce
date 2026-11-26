import { Pool } from "pg";
import { sql } from "drizzle-orm";
import { drizzle, NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

let pool: Pool | null = null;
let db: NodePgDatabase<typeof schema> | null = null;

// Created lazily so tests can point DATABASE_URL at the _test database first.
export const getDb = () => {
  if (!db) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    // statement/lock timeouts: a hung DB or a hot row lock fails the request
    // instead of holding a pool connection forever.
    pool = new Pool({
      connectionString: url,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
      lock_timeout: 5000,
      // Client-side cap: statement_timeout is enforced by the server, so a
      // hung server (paused, partitioned) would otherwise never answer.
      query_timeout: 10000,
      // A wallet cancel holds a connection while it waits on inventory (up to
      // INVENTORY_TIMEOUT_MS); room for 20 such waits before others queue (Y1).
      max: 20,
    });
    // Without a listener, an idle client dropped by the server (DB restart)
    // emits an unhandled 'error' and crashes the process.
    pool.on("error", (e) => console.error("[pg] idle client error:", e.message));
    db = drizzle({ client: pool, schema });
  }
  return db;
};

export type Db = ReturnType<typeof getDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
// Either the pool or a transaction handle.
export type Conn = Db | Tx;

export const pingDb = async () => {
  try {
    await getDb().execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
};

export const closeDb = async () => {
  await pool?.end();
  pool = null;
  db = null;
};
