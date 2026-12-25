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
    default:
      return { key: "dispatch.agent.advice", values: {} };
  }
};
