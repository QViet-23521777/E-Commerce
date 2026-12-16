import { Kafka, Producer, logLevel } from "kafkajs";

/** Same shape realtime-service consumes (realtimeServices/src/events/chat.ts). */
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

export type ChatEventPublisher = (event: ChatEvent) => Promise<void>;

let producer: Producer | null = null;
let connecting: Promise<Producer> | null = null;

function getProducer(broker: string): Promise<Producer> {
  if (producer) return Promise.resolve(producer);
  if (!connecting) {
    // Best-effort: fail fast while Kafka is down (the next send tries again)
    // instead of keeping a long retry cycle per send.
    const p = new Kafka({
      clientId: "chat-service",
      brokers: [broker],
      logLevel: logLevel.NOTHING,
      connectionTimeout: 1000,
      retry: { retries: 1, initialRetryTime: 200, maxRetryTime: 500 },
    }).producer();
    connecting = p
      .connect()
      .then(
        () => {
          producer = p;
          return p;
        },
        async (err) => {
          await p.disconnect().catch(() => {});
          throw err;
        },
      )
      .finally(() => {
        connecting = null;
      });
  }
  return connecting;
}

/** Kafka producer; reads KAFKA_BROKER / CHAT_TOPIC on each call and does nothing when the broker is unset. */
const kafkaPublisher: ChatEventPublisher = async (event) => {
  const broker = process.env.KAFKA_BROKER;
  if (!broker) return;
  const p = await getProducer(broker);
  await p.send({
    topic: process.env.CHAT_TOPIC || "chat-events",
    messages: [{ key: event.conversationId, value: JSON.stringify(event) }],
  });
};

let current: ChatEventPublisher = kafkaPublisher;

export const publishChatEvent = (event: ChatEvent): Promise<void> => current(event);

/** Swap the publisher (tests); null restores the Kafka one. */
export function setChatEventPublisher(fn: ChatEventPublisher | null): void {
  current = fn ?? kafkaPublisher;
}

export async function disconnectChatEvents(): Promise<void> {
  const p = producer;
  producer = null;
  if (p) await p.disconnect();
}
