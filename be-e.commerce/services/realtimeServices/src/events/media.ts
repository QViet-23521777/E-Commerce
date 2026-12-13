import type { Server } from "socket.io";
import { userRoom } from "../socket/server";
import type { LiveRooms } from "../socket/live";

// Copied from mediaServices (no cross-service import).
export type MediaEventType =
  | "call.ringing"
  | "call.accepted"
  | "call.rejected"
  | "call.cancelled"
  | "call.missed"
  | "call.ended";

export type MediaEvent = {
  eventId: string;
  type: MediaEventType;
  callId: string;
  conversationId: string;
  callerId: string;
  calleeId: string;
  callerName: string;
  calleeName: string;
  callerSocket?: string;
  calleeSocket?: string;
  status: string;
  durationSec: number | null;
  at: string;
};

const TYPES: ReadonlySet<string> = new Set<MediaEventType>([
  "call.ringing",
  "call.accepted",
  "call.rejected",
  "call.cancelled",
  "call.missed",
  "call.ended",
]);

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Parses a Kafka message value; null for anything that is not a complete call event. */
export function parseMediaEvent(raw: string | Buffer | null): MediaEvent | null {
  if (raw === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw.toString());
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const e = data as Record<string, unknown>;
  if (typeof e.type !== "string" || !TYPES.has(e.type)) return null;
  if (![e.eventId, e.callId, e.conversationId, e.callerId, e.calleeId].every(nonEmpty)) return null;
  return data as MediaEvent;
}

/** Pushes call state changes to both parties' user rooms. */
export function deliverMediaEvent(io: Server, e: MediaEvent): void {
  const caller = userRoom(e.callerId);
  const callee = userRoom(e.calleeId);
  switch (e.type) {
    case "call.ringing":
      io.to(callee).emit("call:incoming", {
        callId: e.callId,
        conversationId: e.conversationId,
        callerId: e.callerId,
        callerName: e.callerName,
      });
      io.to(caller).emit("call:ringing", {
        callId: e.callId,
        conversationId: e.conversationId,
        calleeId: e.calleeId,
        calleeName: e.calleeName,
      });
      return;
    case "call.accepted":
      io.to([caller, callee]).emit("call:accepted", {
        callId: e.callId,
        callerSocket: e.callerSocket,
        calleeSocket: e.calleeSocket,
      });
      return;
    default:
      io.to([caller, callee]).emit("call:ended", { callId: e.callId, status: e.status });
  }
}

export type LiveEvent =
  | { type: "live.started"; sessionId: string }
  | { type: "live.pinned"; sessionId: string; product: unknown }
  | { type: "live.voucher"; sessionId: string; code: string }
  | { type: "live.ended"; sessionId: string; reason: string };

/** Parses a live.* event (started, pinned, voucher, ended); null for anything else. */
export function parseLiveEvent(raw: string | Buffer | null): LiveEvent | null {
  if (raw === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw.toString());
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const e = data as Record<string, unknown>;
  if (!nonEmpty(e.sessionId)) return null;
  if (e.type === "live.started") return { type: "live.started", sessionId: e.sessionId };
  if (e.type === "live.pinned") {
    return e.product === null || (typeof e.product === "object" && e.product !== undefined)
      ? { type: "live.pinned", sessionId: e.sessionId, product: e.product }
      : null;
  }
  if (e.type === "live.voucher" && nonEmpty(e.code)) return { type: "live.voucher", sessionId: e.sessionId, code: e.code };
  if (e.type === "live.ended" && nonEmpty(e.reason)) return { type: "live.ended", sessionId: e.sessionId, reason: e.reason };
  return null;
}

/** Fans a live event out to the room live:{sessionId}; the ended event also empties the room. */
export function deliverLiveEvent(rooms: LiveRooms, e: LiveEvent): void {
  switch (e.type) {
    case "live.started":
      return rooms.started(e.sessionId);
    case "live.pinned":
      return rooms.deliver(e.sessionId, "live:pinned", { sessionId: e.sessionId, product: e.product });
    case "live.voucher":
      return rooms.deliver(e.sessionId, "live:voucher", { sessionId: e.sessionId, code: e.code });
    case "live.ended":
      return rooms.end(e.sessionId, { sessionId: e.sessionId, reason: e.reason });
  }
}
