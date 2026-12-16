import type { Server } from "socket.io";
import { userRoom } from "../socket/server";

export type ChatEvent = {
  eventId: string;
  type: "message.created";
  conversationId: string;
  senderId: string;
  recipientId: string;
  message: {
    id: string;
    senderRole: "buyer" | "shop";
    text: string;
    kind?: "text" | "call";
    call?: { status: string; durationSec: number | null };
    productRef?: unknown;
    createdAt: string;
  };
};

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Parses a Kafka message value; null for anything that is not a complete message.created event. */
export function parseChatEvent(raw: string | Buffer | null): ChatEvent | null {
  if (raw === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw.toString());
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const e = data as Record<string, unknown>;
  const m = e.message as Record<string, unknown> | undefined;
  if (e.type !== "message.created") return null;
  if (![e.eventId, e.conversationId, e.senderId, e.recipientId].every(nonEmpty)) return null;
  if (typeof m !== "object" || m === null || !nonEmpty(m.id)) return null;
  return data as ChatEvent;
}

/** Pushes the message to the recipient and to the sender's other tabs. */
export function deliverChatEvent(io: Server, event: ChatEvent): void {
  const payload = { conversationId: event.conversationId, message: event.message };
  io.to([userRoom(event.recipientId), userRoom(event.senderId)]).emit("chat:message", payload);
}
