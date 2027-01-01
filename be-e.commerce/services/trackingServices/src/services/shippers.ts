import { and, asc, desc, eq, inArray, notInArray } from "drizzle-orm";
import { getDb } from "../db/client";
import { dispatchItems, hubStaff, hubs, shipmentLegs, shipments, shippers } from "../db/schema";
import { DEFAULT_CAPACITY } from "../dispatch/config";
import { releaseDriver } from "../dispatch/custody";
import { checkDriverChange, heldLegs, lockDriver, nextCode } from "../dispatch/drivers";
import { addLog, type Db, type Tx } from "../dispatch/log";
import { workHubOf } from "../dispatch/recall";
import type { DriverKind } from "../dispatch/rules";
import { drivingRoute, type DrivingRoute, type LatLng } from "../geo/osrm";
import { slotView } from "../routing/slots";
import { ScanError, TrackingView, applyScan } from "./shipments";
import { afterStop, currentOrder, tellParties } from "./trip";

export type ShipperJob = {
  orderId: string;
  status: string;
  recipientName: string | null;
  destAddress: string | null;
  /** Null when the buyer pinned no place. */
  dest: { lat: number; lng: number } | null;
  eta: string | null;
  /** The time agreed on with the buyer after a failed delivery. */
  redeliver: { from: string; to: string } | null;
};

/**
 * Gives a user a hub as a driver, or changes the hub, kind or capacity of an
 * existing one. Code, plate and duty stay as the driver left them.
 */
export const assignShipper = async (
  userId: string,
  hubCode: string,
  opts: { kind?: DriverKind; capacity?: number } = {},
): Promise<void> => {
  const db = getDb();
  const [hub] = await db.select({ id: hubs.id }).from(hubs).where(eq(hubs.code, hubCode));
  if (!hub) throw new ScanError(404, "Không tìm thấy kho");

  const created = await db.transaction(async (tx) => {
    const [existing] = await tx.select({ userId: shippers.userId }).from(shippers).where(eq(shippers.userId, userId));
    if (existing) return false;
    const kind = opts.kind ?? "shipper";
    const inserted = await tx
      .insert(shippers)
      .values({ userId, hubId: hub.id, kind, code: await nextCode(tx, kind), capacity: opts.capacity ?? DEFAULT_CAPACITY[kind] })
      .onConflictDoNothing({ target: shippers.userId })
      .returning({ userId: shippers.userId });
    if (inserted.length === 0) return false;
    await addLog(tx, { type: "driver_assigned", hubId: hub.id, driverId: userId, data: { hub: hubCode, kind } });
    return true;
  });
  if (created) return;

  await lockDriver(userId, async (tx, driver) => {
    // Moving gives parcels back first; a refusal below undoes that too.
    if (driver.hubId !== hub.id) await releaseDriver(tx, userId);
    await checkDriverChange(tx, driver, opts);
    await tx
      .update(shippers)
      .set({ hubId: hub.id, kind: opts.kind ?? driver.kind, capacity: opts.capacity ?? driver.capacity })
      .where(eq(shippers.userId, userId));
    await addLog(tx, {
      type: "driver_assigned",
      hubId: hub.id,
      driverId: userId,
      notifyHubIds: [driver.hubId],
      data: { hub: hubCode, kind: opts.kind ?? driver.kind, capacity: opts.capacity ?? driver.capacity },
    });
  });
};

export const removeShipper = async (userId: string): Promise<void> => {
  const [exists] = await getDb().select({ userId: shippers.userId }).from(shippers).where(eq(shippers.userId, userId));
  if (!exists) return;
  await lockDriver(userId, async (tx, driver) => {
    await releaseDriver(tx, userId);
    // Parcels out with them go back to hub staff; those between hubs keep the name.
    const last = (await heldLegs(tx, [userId])).filter((h) => h.leg.mode === "last_mile");
    if (last.length > 0) {
      await tx.update(shipmentLegs).set({ carrierId: null }).where(inArray(shipmentLegs.id, last.map((h) => h.leg.id)));
      await tx
        .update(dispatchItems)
        .set({ active: false })
        .where(and(inArray(dispatchItems.shipmentId, last.map((h) => h.shipment.id)), eq(dispatchItems.active, true)));
    }
    await tx.delete(shippers).where(eq(shippers.userId, userId));
    if (driver.currentShipmentId) {
      const current = await tx.select().from(shipments).where(eq(shipments.id, driver.currentShipmentId));
      await tellParties(tx, current, userId);
    }
    await tx
      .update(shipments)
      .set({ shipperId: null })
      .where(and(eq(shipments.shipperId, userId), notInArray(shipments.status, ["delivered", "cancelled"])));
    await addLog(tx, { type: "driver_removed", hubId: driver.hubId, driverId: userId, data: { code: driver.code } });
  });
};

/** Defence in depth: a user whose shippers row is gone may not act as a shipper. */
export const assertIsShipper = async (userId: string): Promise<void> => {
  const [row] = await getDb().select({ userId: shippers.userId }).from(shippers).where(eq(shippers.userId, userId));
  if (!row) throw new ScanError(403, "Bạn không còn là shipper của kho");
};

export type StaffAssignment = {
  userId: string;
  role: "hub_staff" | "shipper";
  hubCode: string;
  hubName: string;
};

/** Every hub staff member, then every shipper, each with their hub; for the admin staff table. */
export const listStaff = async (): Promise<StaffAssignment[]> => {
  const db = getDb();
  const staff = await db
    .select({ userId: hubStaff.userId, hubCode: hubs.code, hubName: hubs.name })
    .from(hubStaff)
    .innerJoin(hubs, eq(hubs.id, hubStaff.hubId))
    .orderBy(asc(hubs.code), asc(hubStaff.userId));
  const drivers = await db
    .select({ userId: shippers.userId, hubCode: hubs.code, hubName: hubs.name })
    .from(shippers)
    .innerJoin(hubs, eq(hubs.id, shippers.hubId))
    .orderBy(asc(hubs.code), asc(shippers.userId));
  return [
    ...staff.map((r) => ({ ...r, role: "hub_staff" as const })),
    ...drivers.map((r) => ({ ...r, role: "shipper" as const })),
  ];
};

/**
 * The buyer's own pin, or null. An order without one is stored at its delivery
 * hub's position, which would lead the shipper back to the hub.
 */
export const pinFinder = async (db: Db | Tx = getDb()): Promise<(s: { destLat: number | null; destLng: number | null }) => LatLng | null> => {
  const at = await db.select({ lat: hubs.lat, lng: hubs.lng }).from(hubs);
  return ({ destLat: lat, destLng: lng }) =>
    lat === null || lng === null || at.some((h) => h.lat === lat && h.lng === lng) ? null : { lat, lng };
};

type Place = { code: string; name: string; lat: number; lng: number };

/** The shipper's hub (and the one they help out, if any) and the parcels they are delivering now, oldest first; null when not a shipper. */
export const listShipperJobs = async (
  userId: string,
): Promise<{ hub: Place; workHub: Place | null; jobs: ShipperJob[]; currentOrderId: string | null } | null> => {
  const db = getDb();
  const [row] = await db
    .select({ code: hubs.code, name: hubs.name, lat: hubs.lat, lng: hubs.lng })
    .from(shippers)
    .innerJoin(hubs, eq(hubs.id, shippers.hubId))
    .where(eq(shippers.userId, userId));
  if (!row) return null;
  const currentOrderId = await currentOrder(userId);
  const away = await workHubOf(db, userId);
  const mine = await db
    .select()
    .from(shipments)
    .where(and(eq(shipments.shipperId, userId), eq(shipments.status, "out_for_delivery")))
    .orderBy(asc(shipments.createdAt), asc(shipments.id));
  const pinOf = await pinFinder();
  return {
    hub: row,
    workHub: away && { code: away.code, name: away.name, lat: away.lat, lng: away.lng },
    currentOrderId,
    jobs: mine.map((s) => ({
      orderId: s.orderId,
      status: s.status,
      recipientName: s.recipientName,
      destAddress: s.destAddress,
      dest: pinOf(s),
      eta: s.eta ? s.eta.toISOString() : null,
      redeliver: slotView(s),
    })),
  };
};

/**
 * The road from where the shipper stands to a parcel they are delivering, or to
 * their hub when no order is given; null when no road route can be worked out.
 */
export const routeForShipper = async (userId: string, from: LatLng, orderId?: string): Promise<DrivingRoute | null> => {
  const db = getDb();
  const [hub] = await db
    .select({ lat: hubs.lat, lng: hubs.lng })
    .from(shippers)
    .innerJoin(hubs, eq(hubs.id, shippers.hubId))
    .where(eq(shippers.userId, userId));
  if (!hub) throw new ScanError(403, "Bạn không còn là shipper của kho");
  if (orderId === undefined) return drivingRoute(from, (await workHubOf(db, userId)) ?? hub);
  const [s] = await db.select().from(shipments).where(eq(shipments.orderId, orderId));
  if (!s) throw new ScanError(404, "Không tìm thấy đơn hàng");
  if (s.shipperId !== userId) throw new ScanError(403, "Bạn không được giao đơn này");
  if (s.status !== "out_for_delivery") throw new ScanError(409, "Đơn hàng không trong trạng thái đang giao");
  const pin = (await pinFinder())(s);
  return pin && drivingRoute(from, pin);
};

/** The assigned shipper closes the last mile: delivered, or a failed attempt back to the hub. */
export const completeDelivery = async (
  orderId: string,
  userId: string,
  result: "delivered" | "failed",
  note?: string,
): Promise<TrackingView> => {
  const db = getDb();
  const [s] = await db.select().from(shipments).where(eq(shipments.orderId, orderId));
  if (!s) throw new ScanError(404, "Không tìm thấy đơn hàng");
  if (s.shipperId !== userId) throw new ScanError(403, "Bạn không được giao đơn này");
  await assertIsShipper(userId);
  const [lastLeg] = await db
    .select({ fromHubId: shipmentLegs.fromHubId })
    .from(shipmentLegs)
    .where(eq(shipmentLegs.shipmentId, s.id))
    .orderBy(desc(shipmentLegs.seq))
    .limit(1);
  const view = await applyScan({
    orderId,
    type: result === "delivered" ? "delivered" : "failed_attempt",
    actor: { id: userId, role: "shipper", hubId: lastLeg?.fromHubId ?? null },
    note,
  });
  // The parcel is finished either way; the driver's next look at their list repairs the trip.
  await afterStop(userId, s).catch((err) =>
    console.error(`[tracking] trip of ${userId} not moved on:`, (err as Error).message),
  );
  return view;
};
