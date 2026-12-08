import type { Server } from "socket.io";
import { userRoom } from "../socket/server";

/** Mirrors trackingServices' GpsMessage on Redis channel `gps:{orderId}` (no shared package). */
export type GpsMessage = {
  orderId: string;
  buyerId: string;
  sellerIds: string[];
  lat: number;
  lng: number;
  at: string;
};

/** What browsers receive; buyerId/sellerIds are routing data and stay server-side. */
export type GpsPush = { orderId: string; lat: number; lng: number; at: string };

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const inRange = (v: unknown, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max;

/** Parses a Redis message; null for anything that is not a complete, in-range GPS point. */
export function parseGpsMessage(raw: string): GpsMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const m = data as Record<string, unknown>;
  if (![m.orderId, m.buyerId, m.at].every(nonEmpty)) return null;
  if (!Array.isArray(m.sellerIds) || !m.sellerIds.every((s) => typeof s === "string")) return null;
  if (!inRange(m.lat, 90) || !inRange(m.lng, 180)) return null;
  return data as GpsMessage;
}

/** Pushes the point to the buyer and each seller; a user in both roles gets it once. */
export function deliverGps(io: Server, m: GpsMessage): void {
  const payload: GpsPush = { orderId: m.orderId, lat: m.lat, lng: m.lng, at: m.at };
  const rooms = [...new Set([m.buyerId, ...m.sellerIds].map(userRoom))];
  io.to(rooms).emit("tracking:gps", payload);
}
