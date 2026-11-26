// Ids and keywords end up in indexed Postgres text columns: a NUL byte is
// rejected by Postgres outright and a value over ~2.7 KB overflows the btree
// index. Real ids (ObjectId / uuid) are 24–36 chars, so 256 is generous.
export const MAX_TEXT_LEN = 256;

export const isStorableText = (v: unknown): v is string =>
  typeof v === "string" && v.length <= MAX_TEXT_LEN && !v.includes("\u0000");

/** Bad client input: controllers answer 400 with this message. */
export class ValidationError extends Error {}
