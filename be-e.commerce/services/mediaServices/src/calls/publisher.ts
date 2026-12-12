import { Kafka, Producer, logLevel } from "kafkajs";
import type { CallRow } from "../db/schema";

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
  callerSocket?: string; // call.ringing and call.accepted
  calleeSocket?: string; // call.accepted
  status: CallRow["status"];
  durationSec: number | null;
  at: string;
};

type MediaEventPublisher = (e: MediaEvent) => Promise<void>;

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
const kafkaPublisher: MediaEventPublisher = async (e) => {
  const broker = process.env.KAFKA_BROKER;
  if (!broker) return;
  const p = await getProducer(broker);
  await p.send({
    topic: process.env.MEDIA_TOPIC || "media-events",
    messages: [{ key: e.callId, value: JSON.stringify(e) }],
  });
};

let current: MediaEventPublisher = kafkaPublisher;

export const publishMediaEvent = (e: MediaEvent): Promise<void> => current(e);

/** Swap the publisher (tests); null restores the Kafka one. */
export function setMediaEventPublisher(fn: MediaEventPublisher | null): void {
  current = fn ?? kafkaPublisher;
}

export async function disconnectMediaEvents(): Promise<void> {
  const p = producer;
  producer = null;
  if (p) await p.disconnect();
}
