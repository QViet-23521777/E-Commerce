import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/client";
import { ScanType, dispatchItems, dispatchOffers, dispatches, hubStaff, shipmentLegs, shipments } from "../db/schema";
import { LOG_FOR_SCAN, ScanError, applyScan, now, scan } from "../services/shipments";
import { closeOffersOf, heldLegs } from "./drivers";
import { releaseUndeparted } from "./engine";
import { LogType, Tx, addLog } from "./log";

const MAX_NOTE = 80;

/** Trimmed airline or shipping line details; an empty string clears the value. */
export const cleanTransport = (p: {
  company?: unknown;
  ref?: unknown;
}): { transportCompany?: string | null; transportRef?: string | null } => {
  const one = (v: unknown): string | null => {
    if (typeof v !== "string" || v.includes("\0") || v.trim().length > MAX_NOTE) {
      throw new ScanError(400, `Hãng và số hiệu tối đa ${MAX_NOTE} ký tự`);
    }
    return v.trim() || null;
  };
  return {
    ...(p.company !== undefined ? { transportCompany: one(p.company) } : {}),
    ...(p.ref !== undefined ? { transportRef: one(p.ref) } : {}),
  };
};

/**
 * Takes a cancelled parcel away from whoever was asked or had agreed to carry
 * it. The caller holds the parcel's lock, so this touches neither the dispatch
 * nor the driver: the dispatch loop closes a dispatch left without parcels.
 */
export const releaseShipment = async (tx: Tx, shipmentId: string): Promise<void> => {
  const [item] = await tx
    .select({ hubId: dispatches.hubId, dispatchId: dispatches.id, driverId: dispatches.driverId })
    .from(dispatchItems)
    .innerJoin(dispatches, eq(dispatches.id, dispatchItems.dispatchId))
    .where(and(eq(dispatchItems.shipmentId, shipmentId), eq(dispatchItems.active, true)));
  if (!item) return;
  const [offer] = await tx
    .select({ driverId: dispatchOffers.driverId })
    .from(dispatchOffers)
    .where(and(eq(dispatchOffers.dispatchId, item.dispatchId), eq(dispatchOffers.status, "open")));
  await tx
    .update(dispatchItems)
    .set({ active: false })
    .where(and(eq(dispatchItems.shipmentId, shipmentId), eq(dispatchItems.active, true)));
  await tx
    .update(shipmentLegs)
    .set({ carrierId: null })
    .where(and(eq(shipmentLegs.shipmentId, shipmentId), eq(shipmentLegs.status, "pending")));
  await addLog(tx, {
    type: "parcel_released",
    hubId: item.hubId,
    driverId: item.driverId ?? offer?.driverId,
    dispatchId: item.dispatchId,
  });
};

/** Everything a driver gives up when they leave a hub. Call inside lockDriver. */
export const releaseDriver = async (tx: Tx, driverId: string): Promise<void> => {
  await closeOffersOf(tx, driverId);
  // All of their parcels in one ordered go, so no other multi-parcel lock can cross ours.
  // Parcels reported arrived are no longer held, yet releaseUndeparted locks them too.
  const inDispatch = await tx
    .select({ id: dispatchItems.shipmentId })
    .from(dispatchItems)
    .innerJoin(dispatches, eq(dispatches.id, dispatchItems.dispatchId))
    .where(and(eq(dispatches.driverId, driverId), eq(dispatches.status, "accepted"), eq(dispatchItems.active, true)));
  const held = (await heldLegs(tx, [driverId])).map((h) => h.shipment.id);
  const ids = [...new Set([...held, ...inDispatch.map((i) => i.id)])];
  if (ids.length > 0) {
    await tx
      .select({ id: shipments.id })
      .from(shipments)
      .where(inArray(shipments.id, ids))
      .orderBy(asc(shipments.orderId))
      .for("update");
  }
  const open = await tx
    .selectDistinct({ d: dispatches })
    .from(dispatches)
    .innerJoin(dispatchItems, and(eq(dispatchItems.dispatchId, dispatches.id), eq(dispatchItems.active, true)))
    .where(and(eq(dispatches.driverId, driverId), eq(dispatches.status, "accepted")));
  for (const { d } of open) {
    const freed = await releaseUndeparted(tx, d);
    if (freed === 0) continue;
    const [left] = await tx
      .select({ id: dispatchItems.id })
      .from(dispatchItems)
      .where(and(eq(dispatchItems.dispatchId, d.id), eq(dispatchItems.active, true)))
      .limit(1);
    if (!left) await tx.update(dispatches).set({ status: "cancelled", closedAt: now() }).where(eq(dispatches.id, d.id));
    await addLog(tx, {
      type: "parcel_released",
      hubId: d.hubId,
      driverId,
      dispatchId: d.id,
      notifyHubIds: [d.toHubId],
      data: { count: freed },
    });
  }
};

export type BulkResult = { done: string[]; failed: { orderId: string; message: string }[] };

/** Does one thing to each parcel on its own, so one refusal does not undo the others. */
const each = async (orderIds: string[], act: (orderId: string) => Promise<unknown>): Promise<BulkResult> => {
  const result: BulkResult = { done: [], failed: [] };
  for (const orderId of orderIds) {
    try {
      await act(orderId);
      result.done.push(orderId);
    } catch (e) {
      if (!(e instanceof ScanError)) console.error(`[tracking] parcel ${orderId} failed:`, (e as Error).message);
      result.failed.push({ orderId, message: e instanceof ScanError ? e.message : "Lỗi hệ thống" });
    }
  }
  return result;
};

/** One log line and one push per driver and route for parcels handled together. */
const logTogether = async (type: LogType, hubId: string | null, orderIds: string[], extra: Record<string, unknown> = {}) => {
  if (orderIds.length === 0) return;
  const db = getDb();
  const legs = await db
    .select({ orderId: shipments.orderId, leg: shipmentLegs })
    .from(shipments)
    .innerJoin(shipmentLegs, and(eq(shipmentLegs.shipmentId, shipments.id), eq(shipmentLegs.seq, shipments.currentLegSeq)))
    .where(inArray(shipments.orderId, orderIds));
  const groups = new Map<string, typeof legs>();
  for (const row of legs) {
    const key = [row.leg.carrierId, row.leg.fromHubId, row.leg.toHubId].join("|");
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  await db.transaction(async (tx) => {
    for (const group of groups.values()) {
      const { leg } = group[0];
      await addLog(tx, {
        type,
        hubId: (hubId ?? leg.toHubId ?? leg.fromHubId)!,
        driverId: leg.carrierId,
        notifyHubIds: [leg.fromHubId, leg.toHubId],
        data: { ...(group.length === 1 ? { orderId: group[0].orderId } : { count: group.length }), ...extra },
      });
    }
  });
};

/** A driver reports many parcels at once: collected from shops, or brought to a hub. */
export const reportParcels = async (driverId: string, action: "picked_up" | "arrived", orderIds: string[]): Promise<BulkResult> => {
  const result = await each(orderIds, (id) =>
    action === "arrived" ? markArrived(id, driverId, true) : markPickedUp(id, driverId, true),
  );
  if (action === "arrived") await logTogether("arrived", null, result.done, { reported: true });
  else await logTogether("handed_over", null, result.done);
  return result;
};

/** Hub staff scan many parcels at once. */
export const scanMany = async (
  staffId: string,
  type: ScanType,
  orderIds: string[],
  transport?: { company?: string; ref?: string },
): Promise<BulkResult> => {
  const [staff] = await getDb().select({ hubId: hubStaff.hubId }).from(hubStaff).where(eq(hubStaff.userId, staffId));
  if (!staff) throw new ScanError(403, "Bạn không phải nhân viên của kho nào");
  const result = await each(orderIds, (orderId) => scan({ orderId, type, actorId: staffId, transport, quiet: true }));
  const logType = LOG_FOR_SCAN[type];
  if (logType) await logTogether(logType, staff.hubId, result.done);
  return result;
};

export const markPickedUp = async (orderId: string, driverId: string, quiet = false): Promise<void> => {
  const [leg] = await getDb()
    .select({ hubId: shipmentLegs.toHubId })
    .from(shipmentLegs)
    .innerJoin(shipments, eq(shipments.id, shipmentLegs.shipmentId))
    .where(and(eq(shipments.orderId, orderId), eq(shipmentLegs.seq, 1)));
  if (!leg) throw new ScanError(404, "Không tìm thấy đơn hàng");
  // The scan checks, under the parcel's lock, that this driver accepted the pickup.
  // Its view holds the buyer's exact spot, which a pickup driver must not see.
  await applyScan({ orderId, type: "picked_up", actor: { id: driverId, role: "shipper", hubId: leg.hubId }, quiet });
};

/** The driver's part ends here; the hub's own scan still confirms the parcel. */
export const markArrived = async (orderId: string, driverId: string, quiet = false): Promise<void> =>
  getDb().transaction(async (tx) => {
    const [s] = await tx.select().from(shipments).where(eq(shipments.orderId, orderId)).for("update");
    if (!s) throw new ScanError(404, "Không tìm thấy đơn hàng");
    const [leg] = await tx
      .select()
      .from(shipmentLegs)
      .where(and(eq(shipmentLegs.shipmentId, s.id), eq(shipmentLegs.carrierId, driverId)))
      .orderBy(desc(shipmentLegs.seq))
      .limit(1);
    if (!leg || leg.mode === "last_mile") throw new ScanError(403, "Bạn không chở kiện này");
    if (leg.carrierDoneAt) return;
    if (leg.status !== "in_transit") throw new ScanError(409, "Kiện này chưa được bàn giao cho bạn");
    await tx.update(shipmentLegs).set({ carrierDoneAt: now() }).where(eq(shipmentLegs.id, leg.id));
    if (quiet) return;
    await addLog(tx, {
      type: "arrived",
      hubId: leg.toHubId!,
      driverId,
      notifyHubIds: [leg.fromHubId],
      data: { orderId, reported: true },
    });
  });

const SCAN_FOR = {
  pickup: "picked_up",
  transfer: "departed_hub",
  last_mile: "out_for_delivery",
} as const satisfies Record<string, ScanType>;

/** Hands an accepted load, or the named part of it, to its driver. Each parcel stands alone. */
export const handOver = async (
  staffId: string,
  dispatchId: string,
  orderIds?: string[],
): Promise<BulkResult> => {
  const db = getDb();
  const [staff] = await db.select({ hubId: hubStaff.hubId }).from(hubStaff).where(eq(hubStaff.userId, staffId));
  if (!staff) throw new ScanError(403, "Bạn không phải nhân viên của kho nào");
  const [d] = await db.select().from(dispatches).where(eq(dispatches.id, dispatchId));
  if (!d || d.hubId !== staff.hubId) throw new ScanError(404, "Không tìm thấy lượt giao việc");
  if (d.status !== "accepted") throw new ScanError(409, "Chưa có người nhận đơn này");
  const waiting = (
    await db
      .select({ orderId: shipments.orderId })
      .from(dispatchItems)
      .innerJoin(shipments, eq(shipments.id, dispatchItems.shipmentId))
      .innerJoin(shipmentLegs, and(eq(shipmentLegs.shipmentId, shipments.id), eq(shipmentLegs.seq, dispatchItems.legSeq)))
      .where(and(eq(dispatchItems.dispatchId, d.id), eq(dispatchItems.active, true), eq(shipmentLegs.status, "pending")))
      .orderBy(asc(shipments.orderId))
  ).map((r) => r.orderId);
  if (waiting.length === 0) throw new ScanError(409, "Không còn kiện nào để bàn giao");

  const { done, failed } = await each(orderIds ?? waiting, async (orderId) => {
    if (!waiting.includes(orderId)) throw new ScanError(409, "Kiện không còn chờ bàn giao trong lượt này");
    await applyScan({
      orderId,
      type: SCAN_FOR[d.legKind],
      actor: { id: staffId, role: "hub_staff", hubId: staff.hubId },
      carrierId: d.driverId!,
      quiet: true,
    });
  });
  if (done.length > 0) {
    await db.transaction((tx) =>
      addLog(tx, {
        type: "handed_over",
        hubId: d.hubId,
        driverId: d.driverId,
        dispatchId: d.id,
        notifyHubIds: [d.toHubId],
        data: { count: done.length },
      }),
    );
  }
  return { done, failed };
};

/** Records the flight or vessel of a leg leaving this hub, before or after it left. */
export const noteTransport = async (
  staffId: string,
  orderId: string,
  p: { company?: string; ref?: string },
): Promise<void> => {
  const values = cleanTransport(p);
  if (Object.keys(values).length === 0) throw new ScanError(400, "Hãy nhập hãng hoặc số hiệu");
  await getDb().transaction(async (tx) => {
    const [staff] = await tx.select({ hubId: hubStaff.hubId }).from(hubStaff).where(eq(hubStaff.userId, staffId));
    if (!staff) throw new ScanError(403, "Bạn không phải nhân viên của kho nào");
    const [s] = await tx.select().from(shipments).where(eq(shipments.orderId, orderId)).for("update");
    if (!s) throw new ScanError(404, "Không tìm thấy đơn hàng");
    const [leg] = await tx
      .select()
      .from(shipmentLegs)
      .where(and(eq(shipmentLegs.shipmentId, s.id), eq(shipmentLegs.fromHubId, staff.hubId)));
    if (!leg) throw new ScanError(404, "Đơn này không đi từ kho của bạn");
    if (leg.mode !== "air" && leg.mode !== "sea") {
      throw new ScanError(400, "Chỉ ghi hãng và số hiệu cho chặng máy bay, tàu biển");
    }
    if (leg.status === "done") throw new ScanError(409, "Hàng đã tới nơi, không sửa được nữa");
    const [saved] = await tx.update(shipmentLegs).set(values).where(eq(shipmentLegs.id, leg.id)).returning();
    await addLog(tx, {
      type: "transport_noted",
      hubId: staff.hubId,
      notifyHubIds: [leg.toHubId],
      data: { orderId, company: saved.transportCompany, ref: saved.transportRef },
    });
  });
};
