// Who gets the next offer. Pure: no database, no clock.

export type DriverKind = "shipper" | "truck";
export type DriverState = "off" | "free" | "busy";
export type LegKind = "pickup" | "transfer" | "last_mile";

export const driverState = (
  d: { onDuty: boolean; held: number; loadBase: number },
  freeRatio = 0.1,
): DriverState => {
  if (d.held > 0 && (!d.onDuty || d.held > d.loadBase * freeRatio)) return "busy";
  return d.onDuty ? "free" : "off";
};

export type PastOffer = {
  status: "open" | "accepted" | "declined" | "expired" | "cancelled";
  wasBusy: boolean;
};

export type Candidate = {
  userId: string;
  ownHub: boolean;
  /** A free shipper of a nearby hub, asked because this load may borrow. */
  lent?: boolean;
  /** Lent and already fetching parcels here: one trip can take more of them. */
  helping?: boolean;
  /** Said something lately that rules this load out. */
  unsuited?: boolean;
  kind: DriverKind;
  onDuty: boolean;
  held: number;
  loadBase: number;
  capacity: number;
  /** Already carrying something to the dispatch's destination hub. */
  headingThere: boolean;
  distanceKm: number | null;
  lastOfferedAt: Date | null;
  hasOpenOffer: boolean;
  /** Offers of this dispatch in its current round. */
  past: PastOffer[];
};

export type DispatchNeed = { legKind: LegKind; size: number; firstDriverId: string | null };

/** Whether this person may ever carry this leg, whatever they are doing now. */
export const mayCarry = (
  legKind: LegKind,
  c: Pick<Candidate, "ownHub" | "lent" | "kind" | "headingThere">,
): boolean => (legKind === "last_mile" ? (c.ownHub || !!c.lent) && c.kind === "shipper" : c.ownHub || c.headingThere);

/** Withdrawn offers (status `cancelled`) were never the driver's answer, so they do not count. */
const mayBeAsked = (past: PastOffer[], freeNow: boolean): boolean => {
  const asked = past.filter((p) => p.status !== "cancelled");
  if (asked.length === 0) return true;
  return freeNow && asked.length === 1 && asked[0].status === "expired" && asked[0].wasBusy;
};

const nearestFirst = (a: Candidate, b: Candidate): number =>
  (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) ||
  (a.lastOfferedAt?.getTime() ?? 0) - (b.lastOfferedAt?.getTime() ?? 0) ||
  (a.userId < b.userId ? -1 : 1);

export const pickNext = (
  d: DispatchNeed,
  candidates: Candidate[],
  cfg: { maxBusy: number; freeRatio: number },
): { userId: string; wasBusy: boolean } | null => {
  // Someone from another hub is mid-trip by definition, so they count as busy, unless they are lent: those have nothing to do.
  const isFree = (c: Candidate) => (c.ownHub || !!c.lent) && (!!c.helping || driverState(c, cfg.freeRatio) === "free");
  const able = candidates.filter(
    (c) =>
      c.onDuty &&
      !c.hasOpenOffer &&
      !c.unsuited &&
      c.capacity - c.held >= d.size &&
      mayCarry(d.legKind, c) &&
      mayBeAsked(c.past, isFree(c)),
  );

  const first = able.find((c) => c.userId === d.firstDriverId && c.past.length === 0);
  if (first) return { userId: first.userId, wasBusy: !isFree(first) };

  const free = able.filter(isFree).sort((a, b) => Number(!!a.lent) - Number(!!b.lent) || Number(!!b.helping) - Number(!!a.helping) || nearestFirst(a, b))[0];
  if (free) return { userId: free.userId, wasBusy: false };

  const busyAsked = candidates
    .flatMap((c) => c.past)
    .filter((p) => p.wasBusy && p.status !== "cancelled").length;
  if (busyAsked >= cfg.maxBusy) return null;
  const busy = able.sort(nearestFirst)[0];
  return busy ? { userId: busy.userId, wasBusy: true } : null;
};
