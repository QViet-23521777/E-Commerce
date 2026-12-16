import { and, asc, desc, eq, notInArray } from "drizzle-orm";
import { getDb } from "../db/client";
import { hubStaff, hubs, shipmentLegs, shipments, shippers } from "../db/schema";
import { ScanError, TrackingView, applyScan } from "./shipments";

export type ShipperJob = {
  orderId: string;
  status: string;
  destAddress: string | null;
  dest: { lat: number; lng: number } | null;
  eta: string | null;
};

export const assignShipper = async (userId: string, hubCode: string): Promise<void> => {
  const db = getDb();
  const [hub] = await db.select({ id: hubs.id }).from(hubs).where(eq(hubs.code, hubCode));
  if (!hub) throw new ScanError(404, "Không tìm thấy kho");
  await db
    .insert(shippers)
    .values({ userId, hubId: hub.id })
    .onConflictDoUpdate({ target: shippers.userId, set: { hubId: hub.id } });
};

export const removeShipper = async (userId: string): Promise<void> => {
  await getDb().transaction(async (tx) => {
    await tx.delete(shippers).where(eq(shippers.userId, userId));
    await tx
      .update(shipments)
      .set({ shipperId: null })
      .where(and(eq(shipments.shipperId, userId), notInArray(shipments.status, ["delivered", "cancelled"])));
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

/** The shipper's hub and the parcels they are delivering now, oldest first; null when not a shipper. */
export const listShipperJobs = async (
  userId: string,
): Promise<{ hub: { code: string; name: string }; jobs: ShipperJob[] } | null> => {
  const db = getDb();
  const [row] = await db
    .select({ code: hubs.code, name: hubs.name })
    .from(shippers)
    .innerJoin(hubs, eq(hubs.id, shippers.hubId))
    .where(eq(shippers.userId, userId));
  if (!row) return null;
  const mine = await db
    .select()
    .from(shipments)
    .where(and(eq(shipments.shipperId, userId), eq(shipments.status, "out_for_delivery")))
    .orderBy(asc(shipments.createdAt), asc(shipments.id));
  return {
    hub: { code: row.code, name: row.name },
    jobs: mine.map((s) => ({
      orderId: s.orderId,
      status: s.status,
      destAddress: s.destAddress,
      dest: s.destLat !== null && s.destLng !== null ? { lat: s.destLat, lng: s.destLng } : null,
      eta: s.eta ? s.eta.toISOString() : null,
    })),
  };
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
  return applyScan({
    orderId,
    type: result === "delivered" ? "delivered" : "failed_attempt",
    actor: { id: userId, role: "shipper", hubId: lastLeg?.fromHubId ?? null },
    note,
  });
};
