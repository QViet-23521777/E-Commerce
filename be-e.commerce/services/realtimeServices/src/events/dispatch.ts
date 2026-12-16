import type { Server } from "socket.io";
import { ADMIN_ROOM, userRoom } from "../socket/server";

/** Mirrors trackingServices' DispatchEventMessage (no shared package). */
export type DispatchEventMessage = {
  eventId: string;
  type: "dispatch.event";
  kind: string;
  dispatchId: string | null;
  /** Routing data; browsers never see it. */
  recipients: string[];
  occurredAt: string;
};

/** Parses a Kafka message value; null for anything that is not a complete dispatch.event. */
export function parseDispatchEvent(raw: string | Buffer | null): DispatchEventMessage | null {
  if (raw === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw.toString());
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const e = data as Record<string, unknown>;
  if (e.type !== "dispatch.event" || typeof e.kind !== "string") return null;
  if (e.dispatchId !== null && typeof e.dispatchId !== "string") return null;
  if (!Array.isArray(e.recipients) || !e.recipients.every((r) => typeof r === "string")) return null;
  return data as DispatchEventMessage;
}

/** Tells the driver, the hubs involved and every admin that something changed; they refetch. */
export function deliverDispatchEvent(io: Server, e: DispatchEventMessage): void {
  io.to([ADMIN_ROOM, ...e.recipients.map(userRoom)]).emit("dispatch:changed", { kind: e.kind, dispatchId: e.dispatchId });
}
