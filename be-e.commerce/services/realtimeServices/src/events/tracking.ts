import type { Server } from "socket.io";
import { userRoom } from "../socket/server";

/** Mirrors trackingServices' TrackingEventMessage (no shared package). */
export type TrackingEventMessage = {
  eventId: string;
  type: "tracking.event";
  orderId: string;
  buyerId: string;
  sellerIds: string[];
  scan: string;
  hubName: string | null;
  shipmentStatus: string;
  eta: string | null;
  occurredAt: string;
};

/** What browsers receive; buyerId/sellerIds are routing data and stay server-side. */
export type TrackingPush = {
  orderId: string;
  scan: string;
  hubName: string | null;
  shipmentStatus: string;
  eta: string | null;
  occurredAt: string;
};

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Parses a Kafka message value; null for anything that is not a complete tracking.event. */
export function parseTrackingEvent(raw: string | Buffer | null): TrackingEventMessage | null {
  if (raw === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw.toString());
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const e = data as Record<string, unknown>;
  if (e.type !== "tracking.event") return null;
  if (![e.orderId, e.buyerId, e.scan, e.occurredAt].every(nonEmpty)) return null;
  if (!Array.isArray(e.sellerIds) || !e.sellerIds.every((s) => typeof s === "string")) return null;
  return data as TrackingEventMessage;
}

/** Pushes the scan to the buyer and each seller; a user in both roles gets it once. */
export function deliverTrackingEvent(io: Server, event: TrackingEventMessage): void {
  const payload: TrackingPush = {
    orderId: event.orderId,
    scan: event.scan,
    hubName: event.hubName ?? null,
    shipmentStatus: event.shipmentStatus,
    eta: event.eta ?? null,
    occurredAt: event.occurredAt,
  };
  const rooms = [...new Set([event.buyerId, ...event.sellerIds].map(userRoom))];
  io.to(rooms).emit("tracking:event", payload);
}
