// Chat timestamp label. No imports, so node --test can load it directly.

/** The formatters of useFormat() this helper needs; passed in so lib stays hook-free. */
export type ChatTimeFormat = { time(v: string): string; date(v: string): string };

/**
 * Locale-aware chatTimeLabel: today → the time, yesterday → `{ key: "chat.yesterday" }`
 * for the caller to translate (`chat.yesterday`, from the root translator), older → the short date.
 */
export function chatTimeLabelFor(iso: string, fmt: ChatTimeFormat): { key: "chat.yesterday" } | { text: string } {
  if (!iso) return { text: "" };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { text: "" };
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return { text: fmt.time(iso) };
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return { key: "chat.yesterday" };
  return { text: fmt.date(iso) };
}
