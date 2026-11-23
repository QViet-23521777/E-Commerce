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

// Escape LIKE wildcards so user input is matched literally.
export const escapeLike = (value: string) =>
  value.replace(/[\\%_]/g, (m) => `\\${m}`);
