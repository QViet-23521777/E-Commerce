const num = (name: string, fallback: number): number => {
  const raw = process.env[name];
  const v = Number(raw);
  return raw && Number.isFinite(v) && v >= 0 ? v : fallback;
};

/** Dispatch timings and limits. Read on every call so a test or a demo can change them. */
export const dispatchConfig = () => ({
  freeMs: num("DISPATCH_FREE_SEC", 300) * 1000,
  busyMs: num("DISPATCH_BUSY_SEC", 120) * 1000,
  /** Busy people asked per round before the dispatch waits for a free one. */
  maxBusy: num("DISPATCH_MAX_BUSY", 10),
  /** Free once this share or less of the last load is left. */
  freeRatio: num("DISPATCH_FREE_RATIO", 0.1),
  /** How far away a hub may be for its free shippers to be asked, by road. */
  borrowKm: num("DISPATCH_BORROW_KM", 15),
  /** A hub taking in parcels one after another is left to finish: nothing new for this long. */
  settleMs: num("DISPATCH_SETTLE_SEC", 20) * 1000,
  /** A sample driver (nobody behind the account) accepts after this long. */
  autoAcceptMs: num("DISPATCH_AUTO_ACCEPT_SEC", 10) * 1000,
  /** Road legs may not start without someone who accepted them. */
  requireCarrier: process.env.REQUIRE_CARRIER === "true",
});

export const DEFAULT_CAPACITY = { shipper: 30, truck: 300 } as const;
export const MAX_CAPACITY = 1000;
export const LOCATION_TTL_SEC = 600;
