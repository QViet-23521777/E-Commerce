import { Kafka, logLevel } from "kafkajs";
import type { Server } from "socket.io";
import type { RealtimeConfig } from "../config";
import { deliverChatEvent, parseChatEvent } from "./chat";

/** Consumes chat events and pushes them to user rooms. Resolves with a stop function once subscribed. */
export async function startChatConsumer(
  io: Server,
  cfg: Pick<RealtimeConfig, "kafkaBroker" | "chatTopic">,
): Promise<() => Promise<void>> {
  const kafka = new Kafka({
    clientId: "realtime-service",
    brokers: [cfg.kafkaBroker],
    logLevel: logLevel.ERROR,
  });
  const consumer = kafka.consumer({ groupId: "realtime-service" });
  try {
    await consumer.connect();
    await consumer.subscribe({ topic: cfg.chatTopic, fromBeginning: false });
    await consumer.run({
      eachMessage: async ({ message }) => {
        const event = parseChatEvent(message.value);
        if (!event) {
          console.warn("[realtime] skipped an invalid chat event");
          return;
        }
        deliverChatEvent(io, event);
      },
    });
  } catch (err) {
    await consumer.disconnect().catch(() => {});
    throw err;
  }
  return () => consumer.disconnect();
}
