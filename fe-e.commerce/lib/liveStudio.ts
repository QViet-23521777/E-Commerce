// Pure helpers for the shop's live studio (no imports so node --test can load it).

export type StudioError = { status?: number; message?: string } | null | undefined;

/** A failed call: the gateway's message when it sent one, else a key under shop.studio shown at render. */
export type StudioFailure = { message?: string; key: string };

export function studioFailure(err: StudioError, key: string): StudioFailure {
  return err?.message ? { message: err.message, key } : { key };
}

/** Message to show: the server's own (already translated) one, else the translated fallback. */
export function studioErrorText(f: StudioFailure, translate: (key: string) => string): string {
  return f.message || translate(f.key);
}

export type VoucherForm = { type: string; value: string; minOrder: string; usageLimit: string };

export type VoucherPayload = {
  discountType: "fixed" | "percentage";
  discountValue: number;
  minOrderAmount?: number;
  usageLimit?: number;
};

/** Form strings to the createLiveVoucher input, or null when the value is not a positive number. */
export function voucherPayload(f: VoucherForm): VoucherPayload | null {
  const discountValue = Number(f.value);
  if (!Number.isFinite(discountValue) || discountValue <= 0) return null;
  const discountType = f.type === "percentage" ? "percentage" : "fixed";
  if (discountType === "percentage" && discountValue > 100) return null;
  const out: VoucherPayload = { discountType, discountValue };
  const min = Number(f.minOrder);
  if (f.minOrder.trim() && Number.isFinite(min) && min > 0) out.minOrderAmount = min;
  const limit = Math.floor(Number(f.usageLimit));
  if (f.usageLimit.trim() && Number.isFinite(limit) && limit > 0) out.usageLimit = limit;
  return out;
}

/** Camera capture capped at 720p. */
export const CAPTURE_720P = {
  video: { width: { ideal: 1280, max: 1280 }, height: { ideal: 720, max: 720 }, frameRate: { max: 30 } },
  audio: true,
};

export const MAX_RECAPTURES = 3;

/** True when any captured track (anything with a readyState) has already ended. */
export function hasEndedTrack(tracks: { readyState: string }[]): boolean {
  return tracks.some((t) => t.readyState === "ended");
}

/** After a captured track ended on its own: capture again, or give up after `max` tries. */
export function recaptureDecision(attempts: number, max = MAX_RECAPTURES): "retry" | "giveup" {
  return attempts < max ? "retry" : "giveup";
}

/** A capture must stay alive this long before the recapture counter is reset. */
export const CAPTURE_STABLE_MS = 10_000;

export function shouldResetRecaptures(aliveMs: number, stableMs = CAPTURE_STABLE_MS): boolean {
  return aliveMs >= stableMs;
}

/** Keeps the first entry for each productId. */
export function uniqueByProductId<T extends { productId: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(i.productId) ? false : (seen.add(i.productId), true)));
}
