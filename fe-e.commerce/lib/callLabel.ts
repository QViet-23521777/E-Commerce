/** Keys under the `call` namespace; the component translates, this file only picks. */
export type CallMessageKey =
  | "message.missed"
  | "message.rejected"
  | "message.cancelled"
  | "message.videoSeconds"
  | "message.videoMinutes";

export type CallMessageLabel = { key: CallMessageKey; count?: number };

/** Mirrors chat-service `callSummary`: which line a finished-call message shows. */
export function callMessageLabel(status: string, durationSec: number | null): CallMessageLabel {
  switch (status) {
    case "missed":
      return { key: "message.missed" };
    case "rejected":
      return { key: "message.rejected" };
    case "cancelled":
      return { key: "message.cancelled" };
    default: {
      const s = Math.max(0, durationSec ?? 0);
      return s < 60 ? { key: "message.videoSeconds", count: s } : { key: "message.videoMinutes", count: Math.floor(s / 60) };
    }
  }
}
