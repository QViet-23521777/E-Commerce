const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Ids from requests must pass this before reaching Postgres: a non-UUID string
// in a uuid column raises 22P02, which would surface as a 500.
export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID_RE.test(value);
