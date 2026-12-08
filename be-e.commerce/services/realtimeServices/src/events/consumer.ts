import { Kafka, logLevel } from "kafkajs";
import type { Server } from "socket.io";
import type { RealtimeConfig } from "../config";
import { deliverChatEvent, parseChatEvent } from "./chat";
import { deliverTrackingEvent, parseTrackingEvent } from "./tracking";

/** Consumes chat and tracking events and pushes them to user rooms. Resolves with a stop function once subscribed. */
export async function startEventConsumer(
  io: Server,
  cfg: Pick<RealtimeConfig, "kafkaBroker" | "chatTopic" | "trackingTopic">,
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
    await consumer.subscribe({ topic: cfg.trackingTopic, fromBeginning: false });
    await consumer.run({
      eachMessage: async ({ topic, message }) => {
        if (topic === cfg.trackingTopic) {
          const event = parseTrackingEvent(message.value);
          if (!event) {
            console.warn("[realtime] skipped an invalid tracking event");
            return;
          }
          deliverTrackingEvent(io, event);
          return;
        }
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
