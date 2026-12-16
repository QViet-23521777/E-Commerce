const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID_RE.test(value);

// Drizzle wraps driver errors (DrizzleQueryError) — the pg code may be on `cause`.
const pgCode = (error: unknown): string | undefined => {
  const e = error as { code?: string; cause?: { code?: string } } | null;
  return e?.code ?? e?.cause?.code;
};

export const isUniqueViolation = (error: unknown) => pgCode(error) === "23505";
export const isForeignKeyViolation = (error: unknown) => pgCode(error) === "23503";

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
 *   its SQLSTATE `code` so callers can still map 23505 and friends;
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

// Escape LIKE wildcards so user input is matched literally (B6: was an unescaped regex).
export const escapeLike = (value: string) =>
  value.replace(/[\\%_]/g, (m) => `\\${m}`);
