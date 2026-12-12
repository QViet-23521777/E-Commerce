import { randomUUID } from "node:crypto";
import { Kafka, logLevel } from "kafkajs";
import { recordCall } from "../services/chat.services";
import { publishChatEvent } from "./publisher";

// Copy of media-service's MediaEvent (mediaServices/src/calls/publisher.ts); not imported across services.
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

const FINAL_TYPES = new Set<string>(["call.missed", "call.rejected", "call.cancelled", "call.ended"]);

const str = (v: unknown) => typeof v === "string" && v.length > 0;

/**
 * Records a finished call and pushes it to realtime. Unparseable or non-final events are skipped;
 * a DB error is rethrown so kafkajs does not commit the offset and redelivers. A redelivery
 * inserts nothing and publishes nothing.
 */
export async function handleMediaEvent(raw: Buffer | string | null): Promise<void> {
  let event: Partial<MediaEvent>;
  try {
    event = JSON.parse(raw?.toString() ?? "");
  } catch {
    console.warn("[chat] skipped an unparseable media event");
    return;
  }
  if (!event || typeof event !== "object" || !FINAL_TYPES.has(String(event.type))) return;
  if (!str(event.callId) || !str(event.conversationId) || !str(event.callerId)) {
    console.warn("[chat] skipped a media event with missing fields");
    return;
  }
  const result = await recordCall(event as MediaEvent);
  if (!result?.inserted) return;
  const { message } = result;
  // Best-effort push: the call message is already committed.
  await publishChatEvent({
    eventId: randomUUID(),
    type: "message.created",
    conversationId: event.conversationId!,
    senderId: event.callerId!,
    recipientId: result.recipientId,
    message: { ...message, createdAt: message.createdAt.toISOString() },
  }).catch((err) => console.error("publishChatEvent error:", err));
}

/** Consumes media-events from the beginning so calls that ended while chat was down still show up. */
export async function startMediaConsumer(broker: string): Promise<() => Promise<void>> {
  const kafka = new Kafka({ clientId: "chat-service-consumer", brokers: [broker], logLevel: logLevel.ERROR });
  const consumer = kafka.consumer({ groupId: "chat-service" });
  try {
    await consumer.connect();
    await consumer.subscribe({ topic: process.env.MEDIA_TOPIC || "media-events", fromBeginning: true });
    await consumer.run({ eachMessage: async ({ message }) => handleMediaEvent(message.value) });
  } catch (err) {
    await consumer.disconnect().catch(() => {});
    throw err;
  }
  return () => consumer.disconnect();
}
