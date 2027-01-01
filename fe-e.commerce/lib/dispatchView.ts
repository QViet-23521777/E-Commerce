// Wording and small decisions of the dispatch screens. Imports only pure files
// with an explicit .ts (tests run this file as it is); a type-only import is erased.

import { tDesc, translateOr } from "./i18nKeys.ts";
import { shortOrderId } from "./orderCode.ts";
import type { MsgDesc } from "./placeLabel";

export type DriverState = "off" | "free" | "busy";

export function stateLabelKey(s: DriverState): "dispatch.state.off" | "dispatch.state.free" | "dispatch.state.busy" {
  return { off: "dispatch.state.off", free: "dispatch.state.free", busy: "dispatch.state.busy" }[s] as
    | "dispatch.state.off"
    | "dispatch.state.free"
    | "dispatch.state.busy";
}

export type LogDesc = MsgDesc & { changes?: { field: string; from: unknown; to: unknown }[] };

const LOG_PLAIN: Record<string, string> = {
  offer_expired: "offerExpired",
  parcel_released: "parcelReleased",
  duty_on: "dutyOn",
  duty_off: "dutyOff",
  driver_assigned: "driverAssigned",
};

const WHY = new Set(["many", "far", "later", "direction", "off", "other"]);

/**
 * One log line as message keys. Values: `who` is the driver code or "" (the
 * component shows dispatch.log.someone for ""), `order` is "#" + last 8 chars,
 * `count` a number. profile_changed and request_* carry raw `changes`; the
 * component joins them into the `{changes}` value of the message (translate
 * each field with translateOr, raw field as fallback). An empty `who` is shown
 * as dispatch.log.someone ("a driver" in English: lowercase mid-sentence).
 */
export function logDesc(e: { type: string; driverCode: string | null; data: Record<string, unknown> }): LogDesc {
  const d = e.data;
  const who = e.driverCode ?? "";
  const order = shortOrderId(String(d.orderId ?? ""));
  const count = typeof d.count === "number" ? d.count : null;
  const k = (name: string, values?: Record<string, string | number>): LogDesc => ({
    key: `dispatch.log.${name}`,
    ...(values ? { values } : {}),
  });
  const withCount = (name: string, values: Record<string, string | number>) =>
    count !== null ? k(name, { ...values, count }) : k(`${name}NoCount`, values); // i18n-ignore key suffix, not shown
  const request = (name: string): LogDesc => ({
    ...k(name, { who }),
    changes: [{ field: d.type === "kind" || d.type === "capacity" || d.type === "hub" ? d.type : "profile", from: d.from, to: d.to }],
  });
  switch (e.type) {
    case "offer_sent":
      return withCount("offerSent", { who });
    case "offer_accepted":
      return withCount("offerAccepted", { who });
    case "offer_declined":
      if (!WHY.has(String(d.reason))) return k("offerDeclined", { who });
      return k(`offerDeclinedWhy.${d.reason === "direction" ? String(d.area) : String(d.reason)}`, { who, ...(typeof d.value === "number" ? { count: d.value } : {}) });
    case "dispatch_waiting":
      return count !== null ? k("waiting", { count }) : k("waitingNoCount");
    case "dispatch_cancelled":
      return k("dispatchCancelled");
    case "handed_over":
      if (!e.driverCode) return d.orderId || count === null ? k("handedOver.leftOrder", { order }) : k("handedOver.leftCount", { count });
      return d.orderId || count === null ? k("handedOver.toDriverOrder", { who, order }) : k("handedOver.toDriverCount", { who, count });
    case "arrived":
      if (d.reported) {
        return d.orderId || count === null
          ? k("arrived.reportedOrder", { who, order })
          : k("arrived.reportedCount", { who, count });
      }
      return d.orderId || count === null ? k("arrived.order", { order }) : k("arrived.count", { count });
    case "delivered":
      return k("delivered", { order });
    case "failed":
      return k("failed", { order });
    case "profile_changed": {
      const changes = (d.changes ?? {}) as Record<string, { from: unknown; to: unknown }>;
      return { ...k("profileChanged", { who }), changes: Object.entries(changes).map(([field, v]) => ({ field, from: v.from, to: v.to })) };
    }
    case "driver_removed":
      return k("driverRemoved", { code: String(d.code ?? e.driverCode ?? "") });
    case "request_created":
      return request("requestCreated");
    case "request_approved":
      return request("requestApproved");
    case "request_rejected":
      return request("requestRejected");
    case "transport_noted": {
      const company = String(d.company ?? "");
      const ref = String(d.ref ?? "");
      return k("transportNoted", { order, company, ref, transport: [company, ref].filter(Boolean).join(" ") });
    }
    default: {
      const plain = LOG_PLAIN[e.type];
      return plain ? k(plain, { who }) : k("unknown");
    }
  }
}

/** Task lines as keys; `from` and `to` stay raw (the component runs them through placeText). */
export function taskDescs(tasks: { from: string; to: string; count: number; handedOver: boolean }[]): MsgDesc[] {
  return tasks.map((t) => ({
    key: t.handedOver ? "dispatch.task.line" : "dispatch.task.lineWaiting",
    values: { count: t.count, from: t.from, to: t.to },
  }));
}

/** Bulk failures grouped by server message, in order of first appearance. "" means no message. */
export function failureGroups(failed: { orderId: string; message: string }[]): { message: string; count: number }[] {
  const groups = new Map<string, number>();
  for (const f of failed) groups.set(f.message, (groups.get(f.message) ?? 0) + 1);
  return [...groups].map(([message, count]) => ({ message, count }));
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

/** The translator the log line needs: t(key, values) and t.has(key). */
export type Tr = ((key: string, values?: Record<string, string | number>) => string) & { has(key: string): boolean };

/** One log line as text. A missing driver code reads "someone", capitalised when it starts the sentence. */
export function logLineText(t: Tr, e: { type: string; driverCode: string | null; data: Record<string, unknown> }): string {
  const desc = logDesc(e);
  const someone = t("dispatch.log.someone");
  const values = { ...desc.values } as Record<string, string | number>;
  if ("who" in values && values.who === "") values.who = someone;
  if ("code" in values && values.code === "") values.code = someone;
  const show = (v: unknown) =>
    v === null || v === undefined || v === ""
      ? t("dispatch.log.empty")
      : v === "truck" || v === "shipper"
        ? t(`dispatch.kind.${v}`)
        : String(v);
  const changes = (desc.changes ?? [])
    .map((c) => `${translateOr(t, `dispatch.field.${c.field}`, c.field)}: ${show(c.from)} \u2192 ${show(c.to)}`)
    .join(", ");
  const text = tDesc(t as unknown as (key: never, values?: never) => string, { key: desc.key, values: { ...values, changes } });
  return text.startsWith(someone) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** How a driver's name is shown: a real name is capitalised; a blank one is "unnamed" (shown as its own text, not capitalised). */
export function driverNameView(name: string | null | undefined): { text: string; capitalize: true } | { unnamed: true } {
  return name && name.trim() !== "" ? { text: name, capitalize: true } : { unnamed: true };
}
