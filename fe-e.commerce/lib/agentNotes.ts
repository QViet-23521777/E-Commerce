import type { AgentNote, DriverCard } from "./dispatch";
import type { HubShipment } from "./tracking";

/** Message key and values of one note; the driver code and numbers come from the assistant. */
export const agentNoteText = (n: AgentNote): { key: string; values: Record<string, string | number> } => {
  const count = n.data.count ?? 0;
  switch (n.kind) {
    case "retried":
      return { key: "dispatch.agent.retried", values: { count } };
    case "asked_driver":
      return { key: "dispatch.agent.askedDriver", values: { code: n.data.driverCode ?? "?" } };
    case "needs_more":
      return {
        key: n.data.needKind === "truck" ? "dispatch.agent.needsTruck" : "dispatch.agent.needsShipper",
        values: { minFree: n.data.minFree ?? count },
      };
    case "late":
      return { key: "dispatch.agent.late", values: { count } };
    case "auto_sent":
      return { key: "dispatch.agent.autoSent", values: { count } };
    case "grouped":
      return { key: "dispatch.agent.grouped", values: { count } };
    default:
      return { key: "dispatch.agent.advice", values: {} };
  }
};

/** Loads the assistant sent out by itself are history, kept apart from what the hub should act on. */
export const isHistory = (n: AgentNote): boolean => n.kind === "auto_sent" || n.kind === "grouped";

/** How such a load stands now, or null when the server does not say. */
export const outcomeText = (n: AgentNote): { key: string; values: Record<string, string> } | null => {
  if (!n.outcome) return null;
  const { status, driverCode } = n.outcome;
  if (status === "accepted") return { key: "dispatch.agent.outcome.accepted", values: { code: driverCode ?? "?" } };
  return { key: `dispatch.agent.outcome.${status}`, values: {} };
};

/** One thing for the hub to deal with: a load nobody took, or its late parcels. */
export type NoteCard = {
  id: string;
  kind: "load" | "late" | "other";
  /** Newest first. */
  notes: AgentNote[];
  /** Still on the hub's list and still a matter for this card. */
  parcels: HubShipment[];
};

const searching = (s: HubShipment) => s.dispatch?.status === "offering" || s.dispatch?.status === "waiting";

/** Notes grouped by what they are about. A load that found its driver has nothing left to decide, so its card goes. */
export function noteCards(notes: readonly AgentNote[], parcels: readonly HubShipment[]): NoteCard[] {
  const cards = new Map<string, NoteCard>();
  for (const n of notes) {
    if (isHistory(n)) continue;
    const kind = n.kind === "late" ? "late" : n.dispatchId ? "load" : "other";
    const key = kind === "load" ? n.dispatchId! : kind === "late" ? "late" : n.id;
    const card = cards.get(key) ?? { id: key, kind, notes: [], parcels: [] };
    card.notes.push(n);
    cards.set(key, card);
  }
  return [...cards.values()]
    .map((c) => {
      const late = new Set(c.kind === "late" ? c.notes.flatMap((n) => n.data.orderIds ?? []) : []);
      return {
        ...c,
        parcels: parcels.filter((s) => (c.kind === "late" ? late.has(s.orderId) : s.dispatch?.id === c.id && searching(s))),
      };
    })
    .filter((c) => c.kind === "other" || c.parcels.length > 0);
}

/** Drivers of this hub who could take these parcels but are not taking work now. */
export const offDutyFor = (parcels: readonly HubShipment[], drivers: readonly DriverCard[]): DriverCard[] => {
  const toBuyer = parcels.some((s) => s.nextLeg?.mode === "last_mile");
  return drivers
    .filter((d) => !d.onDuty && (!toBuyer || d.kind === "shipper") && d.capacity - d.held >= parcels.length)
    .slice(0, 2);
};

/** Where a late parcel stands now, said to the person who has to move it. */
export const lateHint = (s: HubShipment): { key: string; values: Record<string, string> } => {
  const code = s.carrier?.code;
  const values: Record<string, string> = code ? { code } : {};
  const key = (name: string) => ({ key: `dispatch.agent.lateHint.${name}`, values });
  if (s.status === "in_customs") return key("customs");
  if (s.status === "out_for_delivery") return key(code ? "delivering" : "deliveringNoOne");
  if (s.status === "picked_up" || s.status === "in_transit") return key(code ? "coming" : "comingNoOne");
  if (code) return key("accepted");
  if (s.nextLeg?.mode === "air" || s.nextLeg?.mode === "sea") return key("transport");
  if (s.dispatch?.status === "offering") return key("asking");
  if (s.dispatch?.status === "waiting") return key("nobody");
  return key("unassigned");
};
