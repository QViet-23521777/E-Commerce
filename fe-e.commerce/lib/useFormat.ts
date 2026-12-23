import { useLocale } from "next-intl";
import { intlLocale, type Lang } from "./lang";
import {
  formatDate,
  formatDateTime,
  formatNumber,
  formatTime,
  formatVND,
  type NumberOptions,
} from "./formatCore";

type DateInput = string | number | Date;

export function useFormat() {
  const locale = intlLocale(useLocale() as Lang);
  return {
    price: (n: number) => formatVND(n, locale),
    number: (n: number, options?: NumberOptions) => formatNumber(n, locale, options),
    date: (v: DateInput, style?: "short" | "long") => formatDate(v, locale, style),
    dateTime: (v: DateInput) => formatDateTime(v, locale),
    time: (v: DateInput) => formatTime(v, locale),
  };
}
