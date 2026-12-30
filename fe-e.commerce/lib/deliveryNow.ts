// What the buyer is told while their order is out, as a pure function: unit-tested with `node --test`.

/** A position older than this is shown with its time instead of the minutes left. */
export const STALE_MS = 120_000;

export type DeliveryNow =
  | { key: "waiting" }
  | { key: "coming" }
  | { key: "comingIn"; minutes: number }
  | { key: "comingSince"; at: string }
  | null;

export function deliveryNow(
  view: { status: string; heading?: boolean; lastLocation: { at: string } | null },
  way: { durationS: number } | null,
  now: number,
): DeliveryNow {
  if (view.status !== "out_for_delivery") return null;
  // An older backend sends no `heading`: a position then means the same.
  if (!(view.heading ?? view.lastLocation !== null)) return { key: "waiting" };
  if (!view.lastLocation) return { key: "coming" };
  if (now - Date.parse(view.lastLocation.at) > STALE_MS) return { key: "comingSince", at: view.lastLocation.at };
  return way ? { key: "comingIn", minutes: Math.max(1, Math.round(way.durationS / 60)) } : { key: "coming" };
}
