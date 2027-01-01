// When a parcel that could not be handed over goes out again. Times are Vietnam's.

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const VN_OFFSET_MS = 7 * HOUR_MS; // no daylight saving time
const PARTS = [
  [8, 12],
  [13, 17],
  [17, 20],
] as const;
const DAYS = 3;
/** Time the hub and the assistant need before a slot starts. */
const NOTICE_MS = 2 * HOUR_MS;

/** From this many failures on, people decide what happens to the parcel. */
export const MAX_FAILS = 3;
/** The parcel is offered to shippers this long before its slot. */
export const LEAD_MS = HOUR_MS;

export type Slot = { from: Date; to: Date };

const slotsOfDay = (vnDay: number, at: Date): Slot[] =>
  PARTS.map(([from, to]) => {
    const midnight = vnDay * DAY_MS - VN_OFFSET_MS;
    return { from: new Date(midnight + from * HOUR_MS), to: new Date(midnight + to * HOUR_MS) };
  }).filter((s) => s.from.getTime() - at.getTime() >= NOTICE_MS);

/** The slots a buyer may choose now: the first days that still have one. */
export const openSlots = (at: Date): Slot[] => {
  const today = Math.floor((at.getTime() + VN_OFFSET_MS) / DAY_MS);
  const days: Slot[][] = [];
  for (let day = today; days.length < DAYS; day++) {
    const left = slotsOfDay(day, at);
    if (left.length > 0) days.push(left);
  }
  return days.flat();
};

/** The nearest morning a buyer could have chosen themselves. */
export const nextMorning = (at: Date): Slot =>
  openSlots(at).find((s) => (s.from.getTime() + VN_OFFSET_MS) % DAY_MS === PARTS[0][0] * HOUR_MS)!;

/** An appointment was made and its time is not over. */
export const slotPending = (s: { redeliverTo: Date | null }, at: Date): boolean => s.redeliverTo !== null && s.redeliverTo > at;

export const slotView = (s: { redeliverFrom: Date | null; redeliverTo: Date | null }): { from: string; to: string } | null =>
  s.redeliverFrom && s.redeliverTo ? { from: s.redeliverFrom.toISOString(), to: s.redeliverTo.toISOString() } : null;
