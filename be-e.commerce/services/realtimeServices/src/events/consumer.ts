import { Kafka, logLevel } from "kafkajs";
import type { Server } from "socket.io";
import type { RealtimeConfig } from "../config";
import { deliverChatEvent, parseChatEvent } from "./chat";
import { liveRoomsOf } from "../socket/live";
import { deliverLiveEvent, deliverMediaEvent, parseLiveEvent, parseMediaEvent } from "./media";
import { deliverOrderPlaced, parseOrderPlaced } from "./order";
import { deliverTrackingEvent, parseTrackingEvent } from "./tracking";

/** Consumes chat, tracking, call and new-order events and pushes them to user rooms. Resolves with a stop function once subscribed. */
export async function startEventConsumer(
  io: Server,
  cfg: Pick<RealtimeConfig, "kafkaBroker" | "chatTopic" | "trackingTopic" | "orderTopic" | "mediaTopic">,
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
    await consumer.subscribe({ topic: cfg.orderTopic, fromBeginning: false });
    await consumer.subscribe({ topic: cfg.mediaTopic, fromBeginning: false });
    await consumer.run({
      eachMessage: async ({ topic, message }) => {
        if (topic === cfg.orderTopic) {
          // The topic also carries order.processing for tracking; only new orders go to sellers.
          const event = parseOrderPlaced(message.value);
          if (event) deliverOrderPlaced(io, event);
          return;
        }
        if (topic === cfg.mediaTopic) {
          const live = parseLiveEvent(message.value);
          if (live) {
            const rooms = liveRoomsOf(io);
            if (rooms) deliverLiveEvent(rooms, live);
            return;
          }
          const event = parseMediaEvent(message.value);
          if (!event) {
            console.warn("[realtime] skipped an invalid media event");
            return;
          }
          deliverMediaEvent(io, event);
          return;
        }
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
