import type { AgentNote, DriverCard, Lack } from "./dispatch";
import { MAX_FAILS } from "./redelivery.ts";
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
    case "forecast":
      return { key: n.data.lacks === "shipper" ? "dispatch.agent.forecast.shipper" : "dispatch.agent.forecast.driver", values: {} };
    case "auto_sent":
      return { key: "dispatch.agent.autoSent", values: { count } };
    case "borrowing":
      return { key: "dispatch.agent.borrowing", values: { count } };
    case "lent":
      return { key: "dispatch.agent.lent", values: { count, code: n.data.driverCode ?? "?", hub: n.data.hubCode ?? "?" } };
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

/** One thing for the hub to deal with: a load nobody took, its late parcels, or too few people for the day ahead. */
export type NoteCard = {
  id: string;
  kind: "load" | "late" | "forecast" | "other";
  /** Newest first; empty while the assistant has not written about this load. */
  notes: AgentNote[];
  /** Still on the hub's list and still a matter for this card. */
  parcels: HubShipment[];
};

const searching = (s: HubShipment) => s.dispatch?.status === "offering" || s.dispatch?.status === "waiting";

/**
 * Notes grouped by what they are about, and a card for every load still looking for a driver, noted or not:
 * the assistant writes only after a while, and a new search starts without notes. The card goes once someone takes the load.
 */
export function noteCards(notes: readonly AgentNote[], parcels: readonly HubShipment[]): NoteCard[] {
  const cards = new Map<string, NoteCard>();
  for (const n of notes) {
    if (isHistory(n)) continue;
    const kind = n.kind === "late" || n.kind === "forecast" ? n.kind : n.dispatchId ? "load" : "other";
    const key = kind === "load" ? n.dispatchId! : kind === "other" ? n.id : kind;
    const card = cards.get(key) ?? { id: key, kind, notes: [], parcels: [] };
    card.notes.push(n);
    cards.set(key, card);
  }
  for (const s of parcels) {
    const id = s.dispatch?.id;
    if (id && searching(s) && !cards.has(id)) cards.set(id, { id, kind: "load", notes: [], parcels: [] });
  }
  return [...cards.values()]
    .map((c) => {
      const late = new Set(c.kind === "late" ? c.notes.flatMap((n) => n.data.orderIds ?? []) : []);
      return {
        ...c,
        parcels: parcels.filter((s) => (c.kind === "late" ? late.has(s.orderId) : s.dispatch?.id === c.id && searching(s))),
      };
    })
    .filter((c) => c.kind === "other" || c.kind === "forecast" || c.parcels.length > 0);
}

/** Drivers of this hub with room for all these parcels: taking work now, or off. Two of each are enough to choose from. */
export const ableFor = (
  parcels: readonly HubShipment[],
  drivers: readonly DriverCard[],
): { onDuty: DriverCard[]; offDuty: DriverCard[] } => {
  const toBuyer = parcels.some((s) => s.nextLeg?.mode === "last_mile");
  const able = drivers.filter((d) => (!toBuyer || d.kind === "shipper") && d.capacity - d.held >= parcels.length);
  return { onDuty: able.filter((d) => d.onDuty).slice(0, 2), offDuty: able.filter((d) => !d.onDuty).slice(0, 2) };
};

/** Drivers who are off and could help with what the hub lacks. */
export const restingFor = (lacks: Lack | undefined, drivers: readonly DriverCard[]): DriverCard[] =>
  drivers.filter((d) => !d.onDuty && d.capacity > d.held && (lacks !== "shipper" || d.kind === "shipper")).slice(0, 4);

/** Why a load has no driver, in one sentence, from how things stand now and not from an older note. */
export const loadSituation = (
  parcels: readonly HubShipment[],
  drivers: readonly DriverCard[],
): { key: string; values: Record<string, string> } => {
  const at = (name: string, code?: string) => {
    const values: Record<string, string> = code ? { code } : {};
    return { key: `dispatch.agent.situation.${name}`, values };
  };
  if (parcels[0]?.dispatch?.status === "offering") return at("asking");
  const { onDuty, offDuty } = ableFor(parcels, drivers);
  if (onDuty[0]) return onDuty.length > 1 ? at("untakenMany") : at("untaken", onDuty[0].code);
  return offDuty[0] ? at("offDuty", offDuty[0].code) : at("none");
};

/** What to tell the hub after sending a load out: nobody may have been free to ask. */
export const sentNotice = <K extends string>(sent: { status: string }, asked: K): K | "hub.nobodyFree" =>
  sent.status === "waiting" ? "hub.nobodyFree" : asked;

/** Where a late parcel stands now, said to the person who has to move it. */
export const lateHint = (s: HubShipment): { key: string; values: Record<string, string | number> } => {
  const code = s.carrier?.code;
  const values: Record<string, string | number> = code ? { code } : {};
  const key = (name: string) => ({ key: `dispatch.agent.lateHint.${name}`, values });
  if (s.status === "in_customs") return key("customs");
  if (s.status === "out_for_delivery") return key(code ? "delivering" : "deliveringNoOne");
  if (s.status === "picked_up" || s.status === "in_transit") return key(code ? "coming" : "comingNoOne");
  if (code) return key("accepted");
  if (s.nextLeg?.mode === "air" || s.nextLeg?.mode === "sea") return key("transport");
  if (s.dispatch?.status === "offering") return key("asking");
  if (s.dispatch?.status === "waiting") return key("nobody");
  if (s.attempts) {
    return { key: `dispatch.agent.lateHint.${s.attempts >= MAX_FAILS ? "failedOften" : "failed"}`, values: { count: s.attempts } };
  }
  return key("unassigned");
};
