/** Days a buyer is told to wait at most, by how far the parcel travels between hubs. */
const DAYS = { sameProvince: 1, near: 3, far: 5, abroad: 7 };
const NEAR_KM = 350;
const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000; // no daylight saving time

type End = { province: string; country: string };

export const promiseDays = (pickup: End, delivery: End, routeKm: number): number => {
  if (pickup.country !== delivery.country) return DAYS.abroad;
  if (pickup.province === delivery.province) return DAYS.sameProvince;
  return routeKm <= NEAR_KM ? DAYS.near : DAYS.far;
};

const vnDay = (at: Date): number => Math.floor((at.getTime() + VN_OFFSET_MS) / DAY_MS);

/** The last moment of the day `days` after `at`, in Vietnam. Migration 0006 repeats this for older orders. */
export const promisedBy = (at: Date, days: number): Date =>
  new Date((vnDay(at) + days + 1) * DAY_MS - VN_OFFSET_MS - 1);

/** Whole days past the promised day: 1 the day after it, 0 when not late. */
export const daysLate = (promised: Date | null, at: Date): number =>
  promised && at > promised ? vnDay(at) - vnDay(promised) : 0;
