import type { AgentNote } from "./dispatch";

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
