import { randomUUID } from "crypto";
import { inArray } from "drizzle-orm";
import type { getDb } from "../db/client";
import { dispatchLog, hubStaff, outbox } from "../db/schema";

export type Db = ReturnType<typeof getDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type LogType =
  | "offer_sent"
  | "offer_accepted"
  | "offer_declined"
  | "offer_expired"
  | "dispatch_waiting"
  | "dispatch_cancelled"
  | "parcel_released"
  | "handed_over"
  | "arrived"
  | "delivered"
  | "failed"
  | "duty_on"
  | "duty_off"
  | "profile_changed"
  | "driver_assigned"
  | "driver_removed"
  | "request_created"
  | "request_approved"
  | "request_rejected"
  | "transport_noted";

/** Says only that something changed; browsers refetch, so no address travels here. */
export type DispatchEventMessage = {
  eventId: string;
  type: "dispatch.event";
  kind: LogType | "agent_note" | "chat" | "trip" | "redelivery";
  dispatchId: string | null;
  recipients: string[];
  occurredAt: string;
};

let changedAt = 0;
/** Whether anything about drivers or dispatches changed lately, as far as this process knows. */
export const changedWithin = (ms: number): boolean => Date.now() - changedAt < ms;

/** Records what happened and queues the push, both in the caller's transaction. */
export const addLog = async (
  tx: Tx,
  e: {
    type: LogType;
    hubId: string;
    driverId?: string | null;
    dispatchId?: string | null;
    data?: Record<string, unknown>;
    notifyHubIds?: (string | null)[];
    notifyUserIds?: string[];
    /** By our own clock, where it is compared with other times of ours; the database's may differ. */
    at?: Date;
  },
): Promise<void> => {
  changedAt = Date.now();
  const hubIds = [...new Set([e.hubId, ...(e.notifyHubIds ?? [])])].filter((h): h is string => !!h);
  const staff = await tx.select({ userId: hubStaff.userId }).from(hubStaff).where(inArray(hubStaff.hubId, hubIds));
  const people = [e.driverId, ...staff.map((s) => s.userId), ...(e.notifyUserIds ?? [])];
  await tx.insert(dispatchLog).values({
    hubId: e.hubId,
    driverId: e.driverId ?? null,
    dispatchId: e.dispatchId ?? null,
    type: e.type,
    data: e.data ?? {},
    ...(e.at ? { createdAt: e.at } : {}),
  });
  await pushChange(tx, e.type, e.dispatchId ?? null, people, e.dispatchId ?? e.driverId ?? e.hubId);
};

/** Queues only the push, in the caller's transaction: these people's pages reload. */
export const pushChange = async (
  tx: Tx,
  kind: DispatchEventMessage["kind"],
  dispatchId: string | null,
  people: (string | null | undefined)[],
  key: string,
): Promise<void> => {
  const message: DispatchEventMessage = {
    eventId: randomUUID(),
    type: "dispatch.event",
    kind,
    dispatchId,
    recipients: [...new Set(people.filter((p): p is string => !!p))],
    occurredAt: new Date().toISOString(),
  };
  await tx.insert(outbox).values({ topic: "tracking-events", key, payload: message });
};

/** The staff of these hubs. */
export const staffOf = async (tx: Tx, hubIds: string[]): Promise<string[]> =>
  (await tx.select({ userId: hubStaff.userId }).from(hubStaff).where(inArray(hubStaff.hubId, hubIds))).map((s) => s.userId);
