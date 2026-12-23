// Translate a key built at runtime (a backend code, a tag…). next-intl 4 types
// t() and t.has() to known keys only, so a plain string needs one cast; it
// lives here instead of at every call site. No imports, so node --test can load it.

/** The parts of a next-intl translator this helper uses. */
export interface KeyTranslator<K extends string> {
  (key: K): string;
  has(key: K): boolean;
}

/**
 * t(key) when the namespace has that key, else `fallback` (unknown codes and
 * old data are shown as they came).
 *   translateOr(t, `status.${order.status}`, order.status)
 */
export function translateOr<K extends string>(t: KeyTranslator<K>, key: string, fallback: string): string {
  return t.has(key as K) ? t(key as K) : fallback;
}

/** Short-month keys of common.monthsShort, indexed by Date#getMonth(). */
export const MONTH_KEYS = [
  "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
] as const;
