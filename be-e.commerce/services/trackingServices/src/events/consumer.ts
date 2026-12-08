import { Kafka, logLevel } from "kafkajs";
import { createShipmentForOrder, OrderProcessing } from "../services/shipments";

const isValid = (e: Partial<OrderProcessing>): boolean =>
  typeof e.orderId === "string" &&
  typeof e.buyerId === "string" &&
  Array.isArray(e.sellerIds) &&
  !!e.shipping &&
  typeof e.shipping === "object";

// The map pin is optional: a number, null (buyer skipped it) or absent (orders from before phase 3).
// Anything else is dropped so a bad pin never costs the order its shipment.
const pinPart = (v: unknown): number | null | undefined =>
  v === undefined || v === null || typeof v === "number" ? v : null;

/**
 * Malformed messages and unroutable orders are logged and skipped so they cannot block the
 * partition. Any other failure (e.g. Postgres unreachable) is rethrown so kafkajs does not
 * commit the offset and redelivers the message.
 */
export async function handleOrderEvent(raw: Buffer | null): Promise<void> {
  let event: Partial<OrderProcessing>;
  try {
    event = JSON.parse(raw?.toString() ?? "");
  } catch {
    console.warn("[tracking] skipped an unparseable order event");
    return;
  }
  if (!event || event.type !== "order.processing") return;
  if (!isValid(event)) {
    console.warn("[tracking] skipped an order.processing event with missing fields");
    return;
  }
  try {
    const shipping = event.shipping!;
    await createShipmentForOrder({
      ...(event as OrderProcessing),
      shipping: { ...shipping, lat: pinPart(shipping.lat), lng: pinPart(shipping.lng) },
    });
  } catch (err) {
    if ((err as Error).message === "NO_ROUTE") {
      console.error(`[tracking] no route for order ${event.orderId}; skipped`);
      return;
    }
    throw err;
  }
}

/** Consumes order-events from the beginning so orders confirmed while tracking was down still ship. */
export async function startOrderConsumer(broker: string): Promise<() => Promise<void>> {
  const kafka = new Kafka({ clientId: "tracking-service", brokers: [broker], logLevel: logLevel.ERROR });
  const consumer = kafka.consumer({ groupId: "tracking-service" });
  try {
    await consumer.connect();
    await consumer.subscribe({ topic: "order-events", fromBeginning: true });
    await consumer.run({ eachMessage: async ({ message }) => handleOrderEvent(message.value) });
  } catch (err) {
    await consumer.disconnect().catch(() => {});
    throw err;
  }
  return () => consumer.disconnect();
}
