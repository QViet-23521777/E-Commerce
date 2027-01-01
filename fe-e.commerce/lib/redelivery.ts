// Times for a second delivery after the first one failed. The server decides
// which ones there are; this only sorts and names them.

export type Slot = { from: string; to: string };

const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000; // no daylight saving time
const inVietnam = (iso: string) => new Date(iso).getTime() + VN_OFFSET_MS;

/** Failures after which the hub talks to the buyer instead. */
export const MAX_FAILS = 3;

export const slotPart = (from: string): "morning" | "afternoon" | "evening" => {
  const hour = (inVietnam(from) % DAY_MS) / 3_600_000;
  return hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
};

/** The slots day by day, by the calendar in Vietnam. */
export const slotDays = <S extends Slot>(slots: readonly S[]): S[][] => {
  const days = new Map<number, S[]>();
  for (const s of slots) {
    const day = Math.floor(inVietnam(s.from) / DAY_MS);
    days.set(day, [...(days.get(day) ?? []), s]);
  }
  return [...days.values()];
};

/** Nothing happens to this parcel until someone at the hub decides. */
export const needsHub = (s: { status: string; attempts?: number; carrier?: unknown; dispatch?: unknown }): boolean =>
  s.status === "at_hub" && (s.attempts ?? 0) >= MAX_FAILS && !s.carrier && !s.dispatch;
