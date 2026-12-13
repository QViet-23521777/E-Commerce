import type { LiveEndReason, PinnedProduct } from "../db/schema";
import { publishMediaEvent } from "../events/producer";

export type LiveEvent =
  | { type: "live.started"; sessionId: string; sellerId: string; title: string }
  | { type: "live.ended"; sessionId: string; reason: LiveEndReason }
  | { type: "live.pinned"; sessionId: string; product: PinnedProduct | null }
  | { type: "live.voucher"; sessionId: string; code: string };

/** Key = sessionId so one session's events stay ordered. Callers treat this as best-effort. */
export const publishLiveEvent = (e: LiveEvent): Promise<void> => publishMediaEvent(e.sessionId, e);
