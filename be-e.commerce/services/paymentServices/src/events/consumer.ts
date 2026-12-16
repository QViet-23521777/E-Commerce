import { Kafka, logLevel } from "kafkajs";
import { applyTrackingEvent, TrackingEventMessage } from "../services/payment.service";

const isValid = (e: Partial<TrackingEventMessage>): boolean =>
  typeof e.orderId === "string" && typeof e.scan === "string";

/**
 * Malformed messages are logged and skipped so they cannot block the partition. A failed
 * DB write is rethrown so kafkajs does not commit the offset and redelivers the message.
 */
export async function handleTrackingMessage(raw: Buffer | null): Promise<void> {
  let event: Partial<TrackingEventMessage>;
  try {
    event = JSON.parse(raw?.toString() ?? "");
  } catch {
    console.warn("[payment] skipped an unparseable tracking event");
    return;
  }
  if (!event || event.type !== "tracking.event") return;
  if (!isValid(event)) {
    console.warn("[payment] skipped a tracking.event with missing fields");
    return;
  }
  await applyTrackingEvent(event as TrackingEventMessage);
}

/** Consumes tracking-events from the beginning so events sent while payment was down still apply. */
export async function startTrackingConsumer(broker: string): Promise<() => Promise<void>> {
  const kafka = new Kafka({ clientId: "payment-service", brokers: [broker], logLevel: logLevel.ERROR });
  const consumer = kafka.consumer({ groupId: "payment-service" });
  try {
    await consumer.connect();
    await consumer.subscribe({ topic: "tracking-events", fromBeginning: true });
    await consumer.run({ eachMessage: async ({ message }) => handleTrackingMessage(message.value) });
  } catch (err) {
    await consumer.disconnect().catch(() => {});
    throw err;
  }
  return () => consumer.disconnect();
}
