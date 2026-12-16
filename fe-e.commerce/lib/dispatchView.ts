// Wording and small decisions of the dispatch screens. No imports: tests run
// this file as it is.

export type DriverState = "off" | "free" | "busy";

export function stateLabel(s: DriverState): string {
  return { off: "Nghỉ", free: "Rảnh", busy: "Bận" }[s];
}

/**
 * Time left on an offer. `elapsedMs` is measured here since the answer arrived,
 * so a phone with a wrong clock still counts down correctly.
 */
export function remainingMs(expiresAt: string, serverNow: string, elapsedMs: number): number {
  return Math.max(0, Date.parse(expiresAt) - Date.parse(serverNow) - elapsedMs);
}

/** "1:47"; rounds up, so "0:00" appears only when time is over. */
export function clock(ms: number): string {
  const sec = Math.ceil(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

const FIELD: Record<string, string> = { code: "mã số", plate: "biển số", vehicleType: "loại xe" };
const REQUEST: Record<string, string> = { kind: "loại người chở", capacity: "sức chở" };
const VALUE: Record<string, string> = { truck: "xe hàng" };

/** One line of the hub-driver channel or the admin feed. */
export function logText(e: { type: string; driverCode: string | null; data: Record<string, unknown> }): string {
  const d = e.data;
  const who = e.driverCode ?? "Người chở";
  const order = `đơn #${String(d.orderId ?? "").slice(-8)}`; // as shortOrderId() shows it
  const Order = `Đơn${order.slice(3)}`;
  const Parcels = typeof d.count === "number" && !d.orderId ? `${d.count} kiện` : Order;
  const load = typeof d.count === "number" ? ` ${d.count} kiện` : "";
  const show = (v: unknown) => (v === null || v === undefined || v === "" ? "trống" : (VALUE[String(v)] ?? String(v)));
  const change = () => `${REQUEST[String(d.type)] ?? "hồ sơ"}: ${show(d.from)} → ${show(d.to)}`;
  switch (e.type) {
    case "offer_sent":
      return `Đã gửi đơn${load} cho ${who}`;
    case "offer_accepted":
      return `${who} đã nhận đơn${load}`;
    case "offer_declined":
      return `${who} đã từ chối đơn`;
    case "offer_expired":
      return `${who} không trả lời, đơn chuyển cho người khác`;
    case "dispatch_waiting":
      return `Chưa có ai nhận đơn${load}, đang chờ người rảnh`;
    case "dispatch_cancelled":
      return "Lượt giao việc đã huỷ";
    case "parcel_released":
      return `Kiện hàng đã được lấy lại khỏi ${who}`;
    case "handed_over":
      if (!e.driverCode) return `${Parcels} đã rời kho`;
      return `Đã bàn giao ${d.orderId ? order : load.trim()} cho ${who}`;
    case "arrived":
      return d.reported
        ? `${who} báo đã tới kho với ${d.orderId ? order : Parcels}`
        : `${Parcels} đã tới kho`;
    case "delivered":
      return `${Order} đã giao thành công`;
    case "failed":
      return `${Order} giao không thành công`;
    case "duty_on":
      return `${who} bắt đầu nhận việc`;
    case "duty_off":
      return `${who} nghỉ nhận việc`;
    case "profile_changed": {
      const changes = (d.changes ?? {}) as Record<string, { from: unknown; to: unknown }>;
      const parts = Object.entries(changes).map(([k, v]) => `${FIELD[k] ?? k}: ${show(v.from)} → ${show(v.to)}`);
      return `${who} đổi ${parts.join(", ")}`;
    }
    case "driver_assigned":
      return `${who} được gán vào kho`;
    case "driver_removed":
      return `${d.code ?? who} đã rời kho`;
    case "request_created":
      return `${who} xin đổi ${change()}`;
    case "request_approved":
      return `Admin duyệt cho ${who} đổi ${change()}`;
    case "request_rejected":
      return `Admin từ chối yêu cầu của ${who} đổi ${change()}`;
    case "transport_noted":
      return `${Order} đi ${[d.company, d.ref].filter(Boolean).join(" ")}`;
    default:
      return "Có cập nhật mới";
  }
}

/** One dispatch covers one next stop. */
export function canDispatchTogether(
  items: { dispatchable?: boolean; nextLeg?: { from: string; to: string } | null }[],
): boolean {
  const first = items[0]?.nextLeg;
  return !!first && items.every((i) => i.dispatchable && i.nextLeg?.from === first.from && i.nextLeg.to === first.to);
}

export function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

const DEPARTURES = ["picked_up", "departed_hub", "out_for_delivery"];

/**
 * What the hub can do with a parcel now. A road or last-mile leg starts by
 * finding someone, then handing over; only air and sea legs leave by a scan.
 */
export function parcelActions<A extends string>(s: {
  nextActions: readonly A[];
  nextLeg?: { mode: string } | null;
  carrier?: unknown;
  dispatch?: { status: string } | null;
  dispatchable?: boolean;
}): { dispatch: boolean; handOver: boolean; scans: A[] } {
  const byAirOrSea = s.nextLeg?.mode === "air" || s.nextLeg?.mode === "sea";
  const leaving = s.nextActions.some((a) => DEPARTURES.includes(a));
  return {
    dispatch: !!s.dispatchable,
    handOver: leaving && !!s.carrier && s.dispatch?.status === "accepted",
    scans: s.nextActions.filter((a) => byAirOrSea || !DEPARTURES.includes(a)),
  };
}

export function taskText(tasks: { from: string; to: string; count: number; handedOver: boolean }[]): string {
  return tasks.map((t) => `${t.count} kiện: ${t.from} → ${t.to}${t.handedOver ? "" : " (chờ bàn giao)"}`).join(" · ");
}

/**
 * Parcels reported together. Every pickup is "from the shop", so the address
 * keeps different shops apart: collecting at one must not mark another's.
 */
export function groupParcels<T extends { from: string; to: string; address: string | null }>(
  parcels: T[],
): { key: string; from: string; to: string; address: string | null; parcels: T[] }[] {
  const groups = new Map<string, { key: string; from: string; to: string; address: string | null; parcels: T[] }>();
  for (const p of parcels) {
    const key = [p.from, p.to, p.address ?? ""].join("|");
    const group = groups.get(key) ?? { key, from: p.from, to: p.to, address: p.address, parcels: [] };
    group.parcels.push(p);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** The fields of `now` that differ from `was`. */
export function changedFields<T extends object>(was: T, now: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(now).filter(([k, v]) => was[k as keyof T] !== v),
  ) as Partial<T>;
}
