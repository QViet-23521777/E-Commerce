import { and, asc, eq, gt, inArray, isNull, lt, lte, notInArray, or, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { agentNotes, dispatchItems, dispatches, hubs, shipmentLegs, shipments, shippers } from "../db/schema";
import { ScanError, lateBy, now } from "../services/shipments";
import { UUID, bad, insertNote, shortText, strings } from "./agent";
import { minutesLeftFor } from "./eta";
import type { Db, Tx } from "./log";

// Parcels past the day promised to the buyer. Each belongs to one hub: where it
// rests, or where it is expected when it is on the road.

/** The hub hears about the same parcel once in this time. */
const TELL_AGAIN_MS = 24 * 60 * 60 * 1000;
const LIMIT = 500;
const MAX_PER_NOTE = 100;
const MAX_DETAIL = 2000;

/** No names, addresses or positions: the assistant needs none. */
export type LateParcel = {
  orderId: string;
  hubId: string;
  status: string;
  daysLate: number;
  /** How it travels next, or now. */
  mode: string;
  attempts: number;
  driverCode: string | null;
  /** The driver said they arrived; the hub has not scanned it yet. */
  driverDone: boolean;
  /** When the driver who has it was last reminded, in the last day. */
  driverToldAt: string | null;
  /** Minutes they needed then, and need now, to get it there, with their other stops on the way; null when not known. */
  driverToldMin: number | null;
  driverMin: number | null;
  /** Someone is being asked, or nobody took it. */
  dispatch: "offering" | "waiting" | null;
};

const TO_NEXT_HUB = ["created", "picked_up", "in_transit"];
const currentLeg = sql`CASE WHEN ${shipments.status} IN ('at_hub', 'in_customs') THEN ${shipments.currentLegSeq} + 1 ELSE ${shipments.currentLegSeq} END`;

export const lateParcels = async (db: Db | Tx, orderIds?: string[]): Promise<LateParcel[]> => (await lateRows(db, orderIds)).map((r) => r.parcel);

/** With who carries each, which stays on the server. */
const lateRows = async (db: Db | Tx, orderIds?: string[]): Promise<{ parcel: LateParcel; carrierId: string | null }[]> => {
  const found = await db
    .select({ s: shipments, leg: shipmentLegs, code: shippers.code, dispatch: dispatches.status })
    .from(shipments)
    .innerJoin(shipmentLegs, and(eq(shipmentLegs.shipmentId, shipments.id), eq(shipmentLegs.seq, currentLeg)))
    .leftJoin(shippers, eq(shippers.userId, shipmentLegs.carrierId))
    .leftJoin(dispatchItems, and(eq(dispatchItems.shipmentId, shipments.id), eq(dispatchItems.active, true)))
    .leftJoin(dispatches, eq(dispatches.id, dispatchItems.dispatchId))
    .where(
      and(
        orderIds ? inArray(shipments.orderId, orderIds) : undefined,
        notInArray(shipments.status, ["delivered", "cancelled"]),
        lt(shipments.promisedAt, now()),
        isNull(shipments.simSpeed),
        // A new time agreed on with the buyer is still ahead.
        or(isNull(shipments.redeliverTo), lte(shipments.redeliverTo, now())),
      ),
    )
    .orderBy(asc(shipments.promisedAt), asc(shipments.id))
    .limit(LIMIT);
  const told = await remindedLately(db);
  return found.map(({ s, leg, code, dispatch }) => ({ carrierId: leg.carrierId, parcel: {
    orderId: s.orderId,
    hubId: (TO_NEXT_HUB.includes(s.status) ? leg.toHubId : leg.fromHubId)!,
    status: s.status,
    daysLate: lateBy(s),
    mode: leg.mode,
    attempts: s.attempts,
    driverCode: code ?? null,
    driverDone: leg.carrierDoneAt !== null,
    driverToldAt: told.get(`${leg.carrierId}|${s.orderId}`)?.at.toISOString() ?? null,
    driverToldMin: told.get(`${leg.carrierId}|${s.orderId}`)?.min ?? null,
    driverMin: null,
    dispatch: dispatch === "offering" || dispatch === "waiting" ? dispatch : null,
  } }));
};

/** Fills in how long each driver still needs. */
const timed = async <T extends { parcel: LateParcel; carrierId: string | null }>(db: Db | Tx, found: T[]): Promise<T[]> => {
  const ids = [...new Set(found.flatMap((r) => (r.parcel.driverCode && !r.parcel.driverDone ? [r.carrierId!] : [])))];
  const left = await minutesLeftFor(db, ids, now());
  for (const r of found) r.parcel.driverMin = left.get(`${r.carrierId}|${r.parcel.orderId}`) ?? null;
  return found;
};

/** When each driver was last reminded of each parcel, and how many minutes it was away. */
const remindedLately = async (db: Db | Tx): Promise<Map<string, { at: Date; min: number | null }>> => {
  const notes = await db
    .select()
    .from(agentNotes)
    .where(and(eq(agentNotes.kind, "hurry"), gt(agentNotes.createdAt, new Date(now().getTime() - TELL_AGAIN_MS))))
    .orderBy(asc(agentNotes.createdAt));
  return new Map(notes.flatMap((n) => (n.data.orderIds as string[]).map((o) => [`${n.driverId}|${o}`, { at: n.createdAt, min: (n.data.minutes as Record<string, number | null> | undefined)?.[o] ?? null }] as const)));
};

/** Reminds the drivers who have these late parcels; each hears about a parcel once a day. */
export const remindDrivers = async (body: Record<string, unknown>): Promise<{ reminded: string[] }> => {
  const hubId = body.hubId;
  if (typeof hubId !== "string" || !UUID.test(hubId)) throw bad();
  const orderIds = strings(body.orderIds, 1, MAX_PER_NOTE);
  return getDb().transaction(async (tx) => {
    // Locked, so two calls at once cannot both remind them.
    const [hub] = await tx.select({ id: hubs.id }).from(hubs).where(eq(hubs.id, hubId)).for("no key update");
    if (!hub) throw new ScanError(404, "Không tìm thấy kho"); // i18n-ignore: only the assistant reads it
    const mine = new Map<string, LateParcel[]>();
    for (const { parcel: p, carrierId } of await timed(tx, await lateRows(tx, orderIds))) {
      if (p.hubId !== hubId || !p.driverCode || p.driverDone || p.driverToldAt) continue;
      mine.set(carrierId!, [...(mine.get(carrierId!) ?? []), p]);
    }
    for (const [driverId, parcels] of mine) {
      const ids = parcels.map((p) => p.orderId);
      const minutes = Object.fromEntries(parcels.map((p) => [p.orderId, p.driverMin]));
      await insertNote(tx, { hubId, dispatchId: null, driverId, kind: "hurry", data: { count: ids.length, orderIds: ids, minutes }, detail: null });
    }
    return { reminded: [...mine.values()].flat().map((p) => p.orderId) };
  });
};

/** Of the parcels this driver was reminded of, how many are still late and still with them. */
export const stillLate = async (db: Db | Tx, driverId: string, orderIds: string[]): Promise<number> =>
  orderIds.length === 0 ? 0 : (await lateRows(db, orderIds)).filter((r) => r.carrierId === driverId && !r.parcel.driverDone).length;

/** Order ids the hub was told about lately. */
const toldLately = async (db: Db | Tx, hubId?: string): Promise<Set<string>> => {
  const notes = await db
    .select({ hubId: agentNotes.hubId, data: agentNotes.data })
    .from(agentNotes)
    .where(
      and(
        hubId ? eq(agentNotes.hubId, hubId) : undefined,
        eq(agentNotes.kind, "late"),
        gt(agentNotes.createdAt, new Date(now().getTime() - TELL_AGAIN_MS)),
      ),
    );
  return new Set(notes.flatMap((n) => (n.data.orderIds as string[]).map((o) => `${n.hubId}|${o}`)));
};

/** Late parcels their hub has not heard about lately. */
export const lateToTell = async (): Promise<LateParcel[]> => {
  const db = getDb();
  const told = await toldLately(db);
  return (await timed(db, await lateRows(db))).map((r) => r.parcel).filter((p) => !told.has(`${p.hubId}|${p.orderId}`));
};

/** Tells one hub about its late parcels; ones no longer late, or told lately, are left out. */
export const tellLate = async (body: Record<string, unknown>): Promise<{ told: string[] }> => {
  const hubId = body.hubId;
  if (typeof hubId !== "string" || !UUID.test(hubId)) throw bad();
  const orderIds = strings(body.orderIds, 1, MAX_PER_NOTE);
  const detail = shortText(body.detail, MAX_DETAIL) ?? null;
  return getDb().transaction(async (tx) => {
    // Locked, so two calls at once cannot both tell it.
    const [hub] = await tx.select({ id: hubs.id }).from(hubs).where(eq(hubs.id, hubId)).for("no key update");
    if (!hub) throw new ScanError(404, "Không tìm thấy kho"); // i18n-ignore: only the assistant reads it
    const known = await toldLately(tx, hubId);
    const told = (await lateParcels(tx, orderIds))
      .filter((p) => p.hubId === hubId && !known.has(`${hubId}|${p.orderId}`))
      .map((p) => p.orderId);
    if (told.length > 0) {
      await insertNote(tx, { hubId, dispatchId: null, driverId: null, kind: "late", data: { count: told.length, orderIds: told }, detail });
    }
    return { told };
  });
};
