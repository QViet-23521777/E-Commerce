import { and, asc, eq, gt, inArray, isNull, lt, notInArray, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { agentNotes, dispatchItems, dispatches, hubs, shipmentLegs, shipments, shippers } from "../db/schema";
import { ScanError, lateBy, now } from "../services/shipments";
import { UUID, bad, insertNote, shortText, strings } from "./agent";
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
  /** Someone is being asked, or nobody took it. */
  dispatch: "offering" | "waiting" | null;
};

const TO_NEXT_HUB = ["created", "picked_up", "in_transit"];
const currentLeg = sql`CASE WHEN ${shipments.status} IN ('at_hub', 'in_customs') THEN ${shipments.currentLegSeq} + 1 ELSE ${shipments.currentLegSeq} END`;

export const lateParcels = async (db: Db | Tx, orderIds?: string[]): Promise<LateParcel[]> => {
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
      ),
    )
    .orderBy(asc(shipments.promisedAt), asc(shipments.id))
    .limit(LIMIT);
  return found.map(({ s, leg, code, dispatch }) => ({
    orderId: s.orderId,
    hubId: (TO_NEXT_HUB.includes(s.status) ? leg.toHubId : leg.fromHubId)!,
    status: s.status,
    daysLate: lateBy(s),
    mode: leg.mode,
    attempts: s.attempts,
    driverCode: code ?? null,
    driverDone: leg.carrierDoneAt !== null,
    dispatch: dispatch === "offering" || dispatch === "waiting" ? dispatch : null,
  }));
};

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
  return (await lateParcels(db)).filter((p) => !told.has(`${p.hubId}|${p.orderId}`));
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
