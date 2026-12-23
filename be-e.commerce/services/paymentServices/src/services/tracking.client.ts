export type TrackingCancelResult = "cancelled" | "too_late";
export type TrackingCancel = (orderId: string) => Promise<TrackingCancelResult>;

export const TRACKING_UNAVAILABLE = "Không huỷ được đơn lúc này, vui lòng thử lại";
const TIMEOUT_MS = 5000;

/**
 * Asks tracking-service to cancel the parcel. 200 → "cancelled", 409 → "too_late"
 * (already picked up). Anything else (network error, timeout, 5xx, a wrong secret)
 * throws TRACKING_UNAVAILABLE: the caller must then change nothing.
 */
const realCancel: TrackingCancel = async (orderId) => {
  const base = process.env.TRACKING_SERVICE_URL || "http://localhost:3011";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/internal/shipments/${encodeURIComponent(orderId)}/cancel`, {
      method: "POST",
      headers: { "x-internal-secret": process.env.INTERNAL_SECRET ?? "" },
      signal: controller.signal,
    });
    if (res.status === 200) return "cancelled";
    if (res.status === 409) return "too_late";
    throw new Error(`tracking answered ${res.status}`); // i18n-ignore logged only
  } catch (error) {
    console.error("[payment] tracking cancel failed:", (error as Error).message);
    throw new Error(TRACKING_UNAVAILABLE);
  } finally {
    clearTimeout(timer);
  }
};

let impl: TrackingCancel = realCancel;

export const cancelShipment: TrackingCancel = (orderId) => impl(orderId);

/** Test seam: replace the client, or pass null to restore the real one. */
export const setTrackingCancel = (fn: TrackingCancel | null): void => {
  impl = fn ?? realCancel;
};
