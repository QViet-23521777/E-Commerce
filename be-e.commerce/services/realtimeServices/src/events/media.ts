import type { Server } from "socket.io";
import { userRoom } from "../socket/server";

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
