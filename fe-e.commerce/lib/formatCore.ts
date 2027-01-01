// Locale-aware formatting with no imports, so node --test can load it directly.
export type Locale = "vi-VN" | "en-US";

// Orders of at least this much (VND) ship free.
export const FREE_SHIPPING_FROM = 500_000;

const TIME_ZONE = "Asia/Ho_Chi_Minh";

type DateInput = string | number | Date;

function toDate(value: DateInput): Date {
  return value instanceof Date ? value : new Date(value);
}

export function formatVND(amount: number, locale: Locale = "vi-VN"): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  }).format(amount);
}

export interface NumberOptions {
  minFractionDigits?: number;
  maxFractionDigits?: number;
}

export function formatNumber(n: number, locale: Locale, options: NumberOptions = {}): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: options.minFractionDigits,
    maximumFractionDigits: options.maxFractionDigits,
  }).format(n);
}

export function formatDate(value: DateInput, locale: Locale, style: "short" | "long" = "short"): string {
  const options: Intl.DateTimeFormatOptions =
    style === "long"
      ? { day: "numeric", month: "long", year: "numeric" }
      : { day: "numeric", month: "short", year: "numeric" };
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: TIME_ZONE }).format(toDate(value));
}

/** Day and month, for dates close to today. */
export function formatDay(value: DateInput, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: TIME_ZONE }).format(toDate(value));
}

export function formatDateTime(value: DateInput, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  }).format(toDate(value));
}

export function formatTime(value: DateInput, locale: Locale): string {
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  }).format(toDate(value));
}
