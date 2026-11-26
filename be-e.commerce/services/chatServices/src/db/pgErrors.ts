const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Ids from requests must pass this before reaching Postgres: a non-UUID string
// in a uuid column raises 22P02, which would surface as a 500.
export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID_RE.test(value);

// Drizzle wraps driver errors (DrizzleQueryError) — the pg code may be on `cause`.
const pgCode = (error: unknown): string | undefined => {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  return e?.code ?? e?.cause?.code;
};

export const isCheckViolation = (error: unknown) => pgCode(error) === "23514";
// lock_timeout expired while waiting for a row lock.
export const isLockTimeout = (error: unknown) => pgCode(error) === "55P03";

const SQLSTATE = /^[0-9A-Z]{5}$/;
const CONNECTION_MESSAGES = [
  "timeout exceeded when trying to connect",
  "Connection terminated",
  // pg client-side query_timeout (hung server).
  "Query read timeout",
];

/**
 * Re-throw a database error without leaking SQL, params or the DB host:
 * - connection failures (ECONNREFUSED, timeouts, …) → "Database unavailable";
 * - Drizzle's "Failed query: <sql> params: …" → the Postgres message, keeping
 *   its SQLSTATE `code` so callers can still map 23514 and friends;
 * - anything else (our own business errors) → unchanged.
 */
export const rethrowDb = (err: unknown): never => {
  const e = err as { message?: string; code?: unknown; cause?: { message?: string; code?: unknown } } | null;
  const inner = e?.cause ?? e;
  const code = inner?.code;
  const message = String(inner?.message ?? "");
  if (
    (typeof code === "string" && code !== "" && !SQLSTATE.test(code)) ||
    CONNECTION_MESSAGES.some((m) => message.includes(m))
  ) {
    throw new Error("Database unavailable");
  }
  if (e?.message?.startsWith("Failed query") && e.cause) {
    throw Object.assign(new Error(String(e.cause.message ?? "Database error")), { code: e.cause.code });
  }
  throw err;
};

/** Wrap an async function so every error it throws goes through rethrowDb. */
export const guardDb =
  <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R> => {
    try {
      return await fn(...args);
    } catch (err) {
      return rethrowDb(err);
    }
  };

/** True when a request string carries a NUL byte, which Postgres text rejects. */
export const hasNul = (value: unknown) => typeof value === "string" && value.includes("\u0000");
