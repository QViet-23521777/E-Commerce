// Chat timestamp label. No imports, so node --test can load it directly.

/** The formatters of useFormat() this helper needs; passed in so lib stays hook-free. */
export type ChatTimeFormat = { time(v: string): string; date(v: string): string };

// The zone formatCore formats in. "Today" is decided there too, so the label
// and the time it shows never disagree for a user outside UTC+7.
const TIME_ZONE = "Asia/Ho_Chi_Minh";
const DAY_MS = 24 * 60 * 60 * 1000;
// i18n-ignore en-CA only because it yields YYYY-MM-DD day keys, never shown
const dayOf = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/**
 * Locale-aware chatTimeLabel: today → the time, yesterday → `{ key: "chat.yesterday" }`
 * for the caller to translate (`chat.yesterday`, from the root translator), older → the short date.
 * `now` is for tests.
 */
export function chatTimeLabelFor(
  iso: string,
  fmt: ChatTimeFormat,
  now: Date = new Date(),
): { key: "chat.yesterday" } | { text: string } {
  if (!iso) return { text: "" };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { text: "" };
  const day = dayOf.format(d);
  if (day === dayOf.format(now)) return { text: fmt.time(iso) };
  // Vietnam has no daylight saving, so a day back is always 24 hours.
  if (day === dayOf.format(new Date(now.getTime() - DAY_MS))) return { key: "chat.yesterday" };
  return { text: fmt.date(iso) };
}
