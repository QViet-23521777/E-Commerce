// Status of a shop voucher as a code (never a label); the page translates it.
// No imports, so node --test can load it directly.

export type VoucherStatus = "active" | "scheduled" | "expired";

// A voucher with no explicit end date is stored with this far-future date
// (the promotion service requires endDate).
export const OPEN_ENDED = "2099-12-31";

/** Dates are "YYYY-MM-DD"; `today` is injectable for tests. */
export function computeVoucherStatus(
  active: boolean,
  validFrom: string,
  validUntil: string,
  today: string = new Date().toISOString().slice(0, 10),
): VoucherStatus {
  if (!active) return "expired";
  if (validUntil && validUntil !== OPEN_ENDED && validUntil < today) return "expired";
  if (validFrom > today) return "scheduled";
  return "active";
}
