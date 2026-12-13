import { Kafka, Producer, logLevel } from "kafkajs";

type RawPublisher = (key: string, event: unknown) => Promise<void>;

let producer: Producer | null = null;
let connecting: Promise<Producer> | null = null;

function getProducer(broker: string): Promise<Producer> {
  if (producer) return Promise.resolve(producer);
  if (!connecting) {
    // Best-effort: fail fast while Kafka is down instead of a long retry cycle per send.
    const p = new Kafka({
      clientId: "media-service",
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

/** Reads KAFKA_BROKER / MEDIA_TOPIC on each call; does nothing when the broker is unset. */
const kafkaPublisher: RawPublisher = async (key, event) => {
  const broker = process.env.KAFKA_BROKER;
  if (!broker) return;
  const p = await getProducer(broker);
  await p.send({
    topic: process.env.MEDIA_TOPIC || "media-events",
    messages: [{ key, value: JSON.stringify(event) }],
  });
};

let current: RawPublisher = kafkaPublisher;

/** Publishes one event to the media-events topic, keyed so a call/session stays ordered. */
export const publishMediaEvent = (key: string, event: unknown): Promise<void> => current(key, event);

/** Swap the publisher (tests); null restores the Kafka one. */
export function setRawEventPublisher(fn: RawPublisher | null): void {
  current = fn ?? kafkaPublisher;
}

export async function disconnectMediaEvents(): Promise<void> {
  const p = producer;
  producer = null;
  if (p) await p.disconnect();
}
