// Translate a key built at runtime (a backend code, a tag…). next-intl 4 types
// t() and t.has() to known keys only, so a plain string needs one cast; it
// lives here instead of at every call site. Imports only pure files (explicit .ts,
// so node --test can load it), never ./api.

import { placeKey, type MsgDesc } from "./placeLabel.ts";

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

/**
 * Translate a descriptor from the pure helpers ({ key, values }). `t` is the
 * root translator; the cast lets next-intl's typed `t` take a runtime key.
 */
export function tDesc(
  t: (key: never, values?: never) => string,
  desc: MsgDesc,
): string {
  return (t as (key: string, values?: Record<string, string | number>) => string)(desc.key, desc.values);
}

/** A message kept in state until it is shown: a key to translate, or a server text as given. */
export type Notice = MsgDesc | { text: string };

export function noticeText(t: (key: never, values?: never) => string, n: Notice): string {
  return "text" in n ? n.text : tDesc(t, n);
}

/** Stored place or note text: the translation when it is one of the fixed names, else as stored. */
export function placeText(
  t: (key: never, values?: never) => string,
  s: string,
): string {
  const key = placeKey(s);
  return key ? (t as (key: string) => string)(key) : s;
}

/** Short-month keys of common.monthsShort, indexed by Date#getMonth(). */
export const MONTH_KEYS = [
  "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
] as const;
