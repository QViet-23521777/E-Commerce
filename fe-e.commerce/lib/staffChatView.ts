import { fold } from "./hubList.ts";
import type { DriverParcel } from "./dispatch";
import type { ShipperJob } from "./tracking";
import type { ChatHub, ChatTarget, ChatThread, StaffChatPortal } from "./staffChat";

// What the chat window of a hub or a driver lists, in which order; no calls here.

export const unreadTotal = (threads: readonly ChatThread[]): number => threads.reduce((n, t) => n + t.unread, 0);

/** Whether this conversation is with the reader's own side: their hub now, or a driver of their hub. */
export const isOwn = (t: ChatThread, myHubCode: string | undefined): boolean =>
  t.ownDriver || (t.with === "hub" && t.hubCode !== null && t.hubCode === myHubCode);

/** Someone the reader may write to now: a buyer being delivered to, or a driver of the hub. */
export type ChatPerson = { orderId: string; name: string | null; address: string | null } | { driverCode: string; name: string | null };

export interface ChatRow {
  key: string;
  with: ChatThread["with"];
  /** The person's or hub's name, when known. */
  name: string | null;
  /** The driver's code or the order id; null for a hub. */
  ref: string | null;
  own: boolean;
  open: { id: string } | ChatTarget;
  /** Null until something was written. */
  thread: ChatThread | null;
}

/** The buyers a driver has parcels for: those out for delivery by name, then those still to collect. */
export function buyersOf(jobs: readonly Pick<ShipperJob, "orderId" | "recipientName" | "destAddress">[], parcels: readonly Pick<DriverParcel, "orderId" | "legKind" | "address">[]): ChatPerson[] {
  const out = jobs.map((j) => ({ orderId: j.orderId, name: j.recipientName ?? null, address: j.destAddress }));
  const named = new Set(jobs.map((j) => j.orderId));
  for (const p of parcels) if (p.legKind === "last_mile" && !named.has(p.orderId)) out.push({ orderId: p.orderId, name: null, address: p.address });
  return out;
}

const refOf = (p: ChatPerson) => ("orderId" in p ? p.orderId : p.driverCode);

/** A conversation as a row, named after the people the page knows. */
export function threadRow(t: ChatThread, myHubCode: string, people: readonly ChatPerson[]): ChatRow {
  const hub = t.with === "hub";
  return {
    key: t.id,
    with: t.with,
    name: hub ? t.title : (people.find((p) => refOf(p) === t.title)?.name ?? null),
    ref: hub ? null : t.title,
    own: isOwn(t, myHubCode),
    open: { id: t.id },
    thread: t,
  };
}

const DRIVER_CODE = /^[a-z]{2}-?\d{1,6}$/i;

/**
 * `talks`: what was written before, newest first, with a driver's present hub always on top.
 * `others`: whom they can start with. A search narrows both, and a whole driver code is offered
 * even for someone the page does not know.
 */
export function chatRows(
  portal: StaffChatPortal,
  hub: ChatHub,
  threads: readonly ChatThread[],
  hubs: readonly ChatHub[],
  people: readonly ChatPerson[],
  search = "",
): { talks: ChatRow[]; others: ChatRow[] } {
  const hubRow = (h: ChatHub): ChatRow => ({ key: `hub:${h.code}`, with: "hub", name: h.name, ref: null, own: h.code === hub.code, open: { hubCode: h.code }, thread: null });
  const rows = threads.map((t) => threadRow(t, hub.code, people));
  const known = new Set(threads.map((t) => (t.with === "hub" ? t.hubCode : t.title)));
  const isMine = (r: ChatRow) => portal === "shipper" && r.with === "hub" && r.own;
  const mine = portal === "shipper" ? [rows.find(isMine) ?? hubRow(hub)] : [];
  const others: ChatRow[] = [
    ...people
      .filter((p) => !known.has(refOf(p)))
      .map((p): ChatRow =>
        "orderId" in p
          ? { key: `order:${p.orderId}`, with: "buyer", name: p.name, ref: p.orderId, own: false, open: { orderId: p.orderId }, thread: null }
          : { key: `driver:${p.driverCode}`, with: "driver", name: p.name, ref: p.driverCode, own: true, open: { driverCode: p.driverCode }, thread: null },
      ),
    ...hubs.filter((h) => h.code !== hub.code && !known.has(h.code)).map(hubRow),
  ];
  const q = fold(search.trim());
  const hit = (r: ChatRow) => !q || fold(`${r.name ?? ""} ${r.ref ?? ""}`).includes(q);
  const found = { talks: [...mine, ...rows.filter((r) => !isMine(r))].filter(hit), others: others.filter(hit) };
  const code = search.trim().toUpperCase().replace(/^([A-Z]{2})(\d)/, "$1-$2");
  if (DRIVER_CODE.test(code) && ![...found.talks, ...found.others].some((r) => r.ref === code)) {
    found.others.push({ key: `code:${code}`, with: "driver", name: null, ref: code, own: false, open: { driverCode: code }, thread: null });
  }
  return found;
}

/** Lines a press sends, by who writes to whom. */
export const quickKeys = (portal: StaffChatPortal, to: ChatThread["with"]): string[] => {
  if (portal === "hub") return ["whereAreYou", "comeToHub"];
  if (to === "hub") return ["onMyWay", "noAnswer", "runningLate"];
  return to === "buyer" ? ["comingToYou", "arrived"] : [];
};
