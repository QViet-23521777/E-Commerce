import type { Server } from "socket.io";
import { userRoom } from "../socket/server";

/** Mirrors paymentServices' OrderPlaced (no shared package). */
export type OrderPlacedMessage = {
  eventId: string;
  type: "order.placed";
  orderId: string;
  buyerId: string;
  sellerIds: string[];
  amount: number;
  occurredAt: string;
};

/** What a seller's browser receives: enough to refresh its order list. */
export type OrderNewPush = { orderId: string; amount: number; occurredAt: string };

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Parses a Kafka message value; null for anything that is not a complete order.placed (order-events also carries order.processing). */
export function parseOrderPlaced(raw: string | Buffer | null): OrderPlacedMessage | null {
  if (raw === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw.toString());
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const e = data as Record<string, unknown>;
  if (e.type !== "order.placed") return null;
  if (![e.orderId, e.occurredAt].every(nonEmpty)) return null;
  if (!Array.isArray(e.sellerIds) || e.sellerIds.length === 0 || !e.sellerIds.every(nonEmpty)) return null;
  return data as OrderPlacedMessage;
}

/** Tells each seller on the order that it arrived. */
export function deliverOrderPlaced(io: Server, event: OrderPlacedMessage): void {
  const payload: OrderNewPush = {
    orderId: event.orderId,
    amount: Number(event.amount) || 0,
    occurredAt: event.occurredAt,
  };
  io.to([...new Set(event.sellerIds.map(userRoom))]).emit("order:new", payload);
}
