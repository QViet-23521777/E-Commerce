import { and, asc, eq, isNull, lt, notExists, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { dispatchItems, dispatchOffers, shipmentLegs, shipments, trackingEvents } from "../db/schema";
import { Tx, pushChange, staffOf } from "../dispatch/log";
import { MAX_FAILS, Slot, nextMorning, openSlots } from "../routing/slots";
import { ScanError, TrackingView, getTrackingForUser, legAfterFail, now } from "./shipments";

// Choosing when a parcel goes out again after a failed delivery.

/** A buyer who chose nothing by then gets the nearest morning. */
const ANSWER_MS = 12 * 60 * 60 * 1000;
const BATCH = 100;

/** The parcel, its lock and its last leg, when a new time can still be set. */
const lockWaiting = async (tx: Tx, orderId: string, buyerId?: string) => {
  const [s] = await tx.select().from(shipments).where(eq(shipments.orderId, orderId)).for("update");
  if (!s || (buyerId !== undefined && s.buyerId !== buyerId)) throw new ScanError(404, "Không tìm thấy đơn hàng");
  const legs = await tx.select().from(shipmentLegs).where(eq(shipmentLegs.shipmentId, s.id));
  const leg = legAfterFail(s, legs);
  if (leg?.carrierId) throw new ScanError(409, "Shipper đã nhận đơn nên không đổi giờ được nữa");
  if (!leg || s.attempts >= MAX_FAILS) throw new ScanError(409, "Đơn này hiện không hẹn giao lại được");
  return { s, leg };
};

const save = async (
  tx: Tx,
  { s, leg }: Awaited<ReturnType<typeof lockWaiting>>,
  slot: Slot,
  by: "buyer" | "system",
  alsoTell: (string | null)[] = [],
) => {
  await tx
    .update(shipments)
    .set({ redeliverFrom: slot.from, redeliverTo: slot.to, redeliverBy: by })
    .where(eq(shipments.id, s.id));
  const staff = await staffOf(tx, leg.fromHubId ? [leg.fromHubId] : []);
  await pushChange(tx, "redelivery", null, [s.buyerId, ...staff, ...alsoTell], s.orderId);
};

/**
 * The buyer's choice. A search under way for the earlier time lets go of the
 * parcel: a driver accepting at this moment waits for its lock, then finds it gone.
 */
export const bookRedelivery = async (orderId: string, buyerId: string, from: unknown): Promise<TrackingView> => {
  await getDb().transaction(async (tx) => {
    const parcel = await lockWaiting(tx, orderId, buyerId);
    const slot = openSlots(now()).find((o) => o.from.toISOString() === from);
    if (!slot) throw new ScanError(400, "Buổi này không còn chọn được, hãy chọn buổi khác");
    // Gone, not just inactive: the hub cancelling that load later must not touch this appointment.
    const left = await tx
      .delete(dispatchItems)
      .where(eq(dispatchItems.shipmentId, parcel.s.id))
      .returning({ dispatchId: dispatchItems.dispatchId, active: dispatchItems.active });
    const item = left.find((i) => i.active);
    const asked = item
      ? await tx
          .select({ id: dispatchOffers.driverId })
          .from(dispatchOffers)
          .where(and(eq(dispatchOffers.dispatchId, item.dispatchId), eq(dispatchOffers.status, "open")))
      : [];
    await save(tx, parcel, slot, "buyer", asked.map((a) => a.id));
  });
  return (await getTrackingForUser(orderId, buyerId))!;
};

/** Sets the nearest morning for buyers who did not answer in time; returns how many. */
export const bookUnanswered = async (): Promise<number> => {
  const db = getDb();
  const due = await db
    .select({ orderId: shipments.orderId })
    .from(shipments)
    .innerJoin(
      shipmentLegs,
      and(eq(shipmentLegs.shipmentId, shipments.id), eq(shipmentLegs.seq, sql`${shipments.currentLegSeq} + 1`)),
    )
    .where(
      and(
        eq(shipments.status, "at_hub"),
        sql`${shipments.attempts} BETWEEN 1 AND ${MAX_FAILS - 1}`,
        isNull(shipments.redeliverFrom),
        isNull(shipments.simSpeed),
        eq(shipmentLegs.mode, "last_mile"),
        isNull(shipmentLegs.carrierId),
        // The hub is already looking for someone.
        notExists(
          db
            .select({ one: sql`1` })
            .from(dispatchItems)
            .where(and(eq(dispatchItems.shipmentId, shipments.id), eq(dispatchItems.active, true))),
        ),
        lt(
          sql`(SELECT max(${trackingEvents.occurredAt}) FROM ${trackingEvents} WHERE ${trackingEvents.shipmentId} = ${shipments.id} AND ${trackingEvents.type} = 'failed_attempt')`,
          sql`${new Date(now().getTime() - ANSWER_MS + 1).toISOString()}::timestamptz`,
        ),
      ),
    )
    .orderBy(asc(shipments.id))
    .limit(BATCH);
  let booked = 0;
  for (const { orderId } of due) {
    try {
      booked += await db.transaction(async (tx) => {
        const parcel = await lockWaiting(tx, orderId);
        const [held] = await tx
          .select({ id: dispatchItems.id })
          .from(dispatchItems)
          .where(and(eq(dispatchItems.shipmentId, parcel.s.id), eq(dispatchItems.active, true)));
        // Chosen or sent out since we looked.
        if (parcel.s.redeliverFrom || held) return 0;
        await save(tx, parcel, nextMorning(now()), "system");
        return 1;
      });
    } catch (err) {
      if (!(err instanceof ScanError)) console.error(`[tracking] no new time set for ${orderId}:`, (err as Error).message);
    }
  }
  return booked;
};
