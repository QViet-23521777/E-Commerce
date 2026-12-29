import { desc, eq, lt } from "drizzle-orm";
import { getDb } from "../db/client";
import { shipments, shipperLocations } from "../db/schema";
import { ScanError, now } from "../services/shipments";
import { assertIsShipper } from "../services/shippers";
import { GpsPoint, getGpsStore } from "./store";

const MIN_INTERVAL_MS = 3000;
const MAX_SPEED_KMH = 150;
const RETENTION_MS = 30 * 86_400_000;
const DEFAULT_PERSIST_EVERY_SEC = 30;

const persistEveryMs = () => {
  const v = Number(process.env.GPS_PERSIST_EVERY_SEC);
  return (Number.isFinite(v) && v >= 0 ? v : DEFAULT_PERSIST_EVERY_SEC) * 1000;
};

export const inRange = (v: unknown, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max;

/** Great-circle distance in km. */
export const haversineKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }): number => {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
};

const redisDown = (err: unknown): ScanError => {
  console.error("[tracking] gps store failed:", (err as Error).message);
  return new ScanError(503, "Không cập nhật được vị trí, thử lại sau");
};

/**
 * Takes one GPS point from the shipment's shipper. `simulated` (the simulation
 * runner only) skips the ownership check, the 3 s rule and the speed check.
 */
export const acceptLocation = async (
  orderId: string,
  shipperId: string,
  p: { lat: number; lng: number; accuracy?: number | null },
  opts: { simulated?: boolean } = {},
): Promise<"accepted" | "ignored"> => {
  const accuracy = p.accuracy ?? null;
  if (!inRange(p.lat, 90) || !inRange(p.lng, 180) || (accuracy !== null && !(inRange(accuracy, Infinity) && accuracy >= 0))) {
    throw new ScanError(400, "Toạ độ không hợp lệ");
  }
  const db = getDb();
  const [s] = await db.select().from(shipments).where(eq(shipments.orderId, orderId));
  if (!s) throw new ScanError(404, "Không tìm thấy đơn hàng");
  if (!opts.simulated && s.shipperId !== shipperId) throw new ScanError(403, "Bạn không được giao đơn này");
  if (!opts.simulated) await assertIsShipper(shipperId);
  if (s.status !== "out_for_delivery") throw new ScanError(409, "Đơn hàng không trong trạng thái đang giao");

  const store = getGpsStore();
  const at = now();
  if (!opts.simulated) {
    let last: GpsPoint | null;
    try {
      last = await store.getLast(orderId);
    } catch (err) {
      throw redisDown(err);
    }
    if (last) {
      const dtMs = at.getTime() - new Date(last.at).getTime();
      if (dtMs < MIN_INTERVAL_MS) return "ignored";
      const kmh = haversineKm(last, p) / (dtMs / 3_600_000);
      if (kmh > MAX_SPEED_KMH) throw new ScanError(422, "Vị trí không hợp lệ");
    }
  }

  const point: GpsPoint = { lat: p.lat, lng: p.lng, accuracy, at: at.toISOString() };
  try {
    await store.setLast(orderId, point);
    if (!opts.simulated) await store.setDriver(shipperId, point);
    await store.publish(orderId, {
      orderId,
      buyerId: s.buyerId,
      sellerIds: s.sellerIds,
      lat: p.lat,
      lng: p.lng,
      at: point.at,
    });
  } catch (err) {
    throw redisDown(err);
  }

  const [lastRow] = await db
    .select({ recordedAt: shipperLocations.recordedAt })
    .from(shipperLocations)
    .where(eq(shipperLocations.shipmentId, s.id))
    .orderBy(desc(shipperLocations.recordedAt))
    .limit(1);
  if (!lastRow || at.getTime() - lastRow.recordedAt.getTime() >= persistEveryMs()) {
    await db.insert(shipperLocations).values({
      shipmentId: s.id,
      shipperId,
      lat: p.lat,
      lng: p.lng,
      accuracyM: accuracy,
      recordedAt: at,
    });
  }
  return "accepted";
};

/** Installed with setOnDelivered: a delivered parcel has no live point. */
export const clearLastPoint = (orderId: string) => getGpsStore().clear(orderId);

/** Deletes GPS history older than 30 days; returns the number of rows removed. */
export const sweepOldLocations = async (): Promise<number> => {
  const cutoff = new Date(now().getTime() - RETENTION_MS);
  const res = await getDb().delete(shipperLocations).where(lt(shipperLocations.recordedAt, cutoff));
  return res.rowCount ?? 0;
};
