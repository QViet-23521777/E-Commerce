import { publishMediaEvent as publishRaw, disconnectMediaEvents } from "../events/producer";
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

const kafkaPublisher: MediaEventPublisher = (e) => publishRaw(e.callId, e);

let current: MediaEventPublisher = kafkaPublisher;

export const publishMediaEvent = (e: MediaEvent): Promise<void> => current(e);

/** Swap the publisher (tests); null restores the Kafka one. */
export function setMediaEventPublisher(fn: MediaEventPublisher | null): void {
  current = fn ?? kafkaPublisher;
}

export { disconnectMediaEvents };
