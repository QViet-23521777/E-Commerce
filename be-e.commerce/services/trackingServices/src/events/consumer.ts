import { Kafka, logLevel } from "kafkajs";
import { createShipmentForOrder, OrderProcessing } from "../services/shipments";

/** Never throws: a bad or failing message is logged and skipped so it cannot block the partition. */
export async function handleOrderEvent(raw: Buffer | null): Promise<void> {
  let event: Partial<OrderProcessing>;
  try {
    event = JSON.parse(raw?.toString() ?? "");
  } catch {
    console.warn("[tracking] skipped an unparseable order event");
    return;
  }
  if (!event || event.type !== "order.processing") return;
  try {
    await createShipmentForOrder(event as OrderProcessing);
  } catch (err) {
    console.error("[tracking] failed to create shipment:", (err as Error).message);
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
