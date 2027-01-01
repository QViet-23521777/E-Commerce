import { and, asc, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { hubs, lastStops, shipments, shippers } from "../db/schema";
import { type Tx, pushChange } from "../dispatch/log";
import { workHubOf } from "../dispatch/recall";
import { type DrivingRoute, type LatLng, drivingRoute } from "../geo/osrm";
import { haversineKm } from "../gps/location";
import { getGpsStore } from "../gps/store";
import { ScanError, getTrackingForUser } from "./shipments";
import { pinFinder } from "./shippers";

type Shipment = typeof shipments.$inferSelect;
type Driver = typeof shippers.$inferSelect;
export type Trip = { currentOrderId: string | null };

const NOT_A_SHIPPER = "Bạn không còn là shipper của kho";

/** Nearest first; those without a pin last, in the order given. */
export const nearestFirst = <T extends { pin: LatLng | null }>(stops: T[], from: LatLng): T[] => {
  const km = (s: T) => (s.pin ? haversineKm(from, s.pin) : Infinity);
  return stops
    .map((s, i) => ({ s, i, d: km(s) }))
    .sort((a, b) => (a.d === b.d ? a.i - b.i : a.d - b.d))
    .map((x) => x.s);
};

/** Redis trouble must not stop a trip: the view hides the point of any other order anyway. */
const quietly = async (what: () => Promise<unknown>): Promise<void> => {
  try {
    await what();
  } catch (err) {
    console.error("[tracking] trip could not reach the gps store:", (err as Error).message);
  }
};

const lastPoint = async (userId: string): Promise<LatLng | null> => {
  let at: LatLng | null = null;
  await quietly(async () => {
    at = (await getGpsStore().getDrivers([userId])).get(userId) ?? null;
  });
  return at;
};

const heldBy = (tx: Tx, userId: string): Promise<Shipment[]> =>
  tx
    .select()
    .from(shipments)
    .where(and(eq(shipments.shipperId, userId), eq(shipments.status, "out_for_delivery")))
    .orderBy(asc(shipments.createdAt), asc(shipments.id));

/** Says only that something changed; the pages of the buyers, sellers and driver ask again. */
export const tellParties = (tx: Tx, about: Pick<Shipment, "buyerId" | "sellerIds">[], userId: string): Promise<void> =>
  pushChange(tx, "trip", null, [userId, ...about.flatMap((s) => [s.buyerId, ...s.sellerIds])], userId);

/**
 * Moves the driver's pointer inside one lock, forgets the live points of both
 * orders and tells their buyers to look again. `pick` answers undefined to
 * leave everything as it is.
 */
const change = async (
  userId: string,
  pick: (tx: Tx, driver: Driver, held: Shipment[]) => Promise<Shipment | null | undefined>,
  /** Where a stop was just finished. */
  left?: LatLng | null,
): Promise<Trip> => {
  const result = await getDb().transaction(async (tx) => {
    const [driver] = await tx.select().from(shippers).where(eq(shippers.userId, userId)).for("update");
    if (!driver) throw new ScanError(403, NOT_A_SHIPPER);
    const held = await heldBy(tx, userId);
    const was = driver.currentShipmentId;
    const picked = await pick(tx, driver, held);
    const next = picked === undefined ? (held.find((s) => s.id === was) ?? null) : picked;
    const moved = (next?.id ?? null) !== was;
    if (moved) await tx.update(shippers).set({ currentShipmentId: next?.id ?? null }).where(eq(shippers.userId, userId));
    if (left) {
      const at = { lat: left.lat, lng: left.lng };
      await tx.insert(lastStops).values({ userId, ...at }).onConflictDoUpdate({ target: lastStops.userId, set: at });
    }
    const [before] = moved && was ? await tx.select().from(shipments).where(eq(shipments.id, was)) : [];
    // Those whose map changes: the old stop, and the new one or the one hidden again.
    const affected = [before, moved || left ? next : null].filter((s): s is Shipment => !!s);
    if (moved || affected.length > 0) await tellParties(tx, affected, userId);
    return { currentOrderId: next?.orderId ?? null, stale: affected.map((s) => s.orderId) };
  });
  for (const orderId of result.stale) await quietly(() => getGpsStore().clear(orderId));
  return { currentOrderId: result.currentOrderId };
};

const nearestOf = async (tx: Tx, driver: Driver, held: Shipment[], from: LatLng | null): Promise<Shipment | null> => {
  if (held.length === 0) return null;
  const pinOf = await pinFinder(tx);
  const start = from ?? (await workHubOf(tx, driver.userId)) ?? (await tx.select({ lat: hubs.lat, lng: hubs.lng }).from(hubs).where(eq(hubs.id, driver.hubId)))[0];
  return nearestFirst(held.map((s) => ({ s, pin: pinOf(s) })), start)[0].s;
};

/** Begins with the stop nearest the driver; a trip already under way goes on. */
export const startTrip = async (userId: string, at?: LatLng): Promise<Trip> => {
  const from = at ?? (await lastPoint(userId));
  return change(userId, async (tx, driver, held) => {
    if (held.some((s) => s.id === driver.currentShipmentId)) return undefined;
    if (held.length === 0) throw new ScanError(409, "Đơn hàng không trong trạng thái đang giao");
    return nearestOf(tx, driver, held, from);
  });
};

export const stopTrip = (userId: string): Promise<Trip> => change(userId, async () => null);

/** The driver chooses which parcel to bring next. */
export const goNext = (userId: string, orderId: string): Promise<Trip> =>
  change(userId, async (tx, _driver, held) => {
    const mine = held.find((s) => s.orderId === orderId);
    if (mine) return mine;
    const [s] = await tx.select().from(shipments).where(eq(shipments.orderId, orderId));
    if (!s) throw new ScanError(404, "Không tìm thấy đơn hàng");
    if (s.shipperId !== userId) throw new ScanError(403, "Bạn không được giao đơn này");
    throw new ScanError(409, "Đơn hàng không trong trạng thái đang giao");
  });

/** What the driver is heading for; moves on by itself when that parcel ended some other way. */
export const currentOrder = async (userId: string): Promise<string | null> => {
  const db = getDb();
  const [d] = await db.select({ current: shippers.currentShipmentId }).from(shippers).where(eq(shippers.userId, userId));
  if (!d?.current) return null;
  const [s] = await db.select().from(shipments).where(eq(shipments.id, d.current));
  if (s?.status === "out_for_delivery" && s.shipperId === userId) return s.orderId;
  const from = await lastPoint(userId);
  const trip = await change(
    userId,
    async (tx, driver, held) =>
      !driver.currentShipmentId || held.some((h) => h.id === driver.currentShipmentId) ? undefined : nearestOf(tx, driver, held, from),
    // They may still be at that door, when the server stopped right after the delivery.
    (s && (await pinFinder())(s)) ?? from,
  );
  return trip.currentOrderId;
};

/** After a stop is delivered or fails: remembers the place, and a running trip goes on to the nearest one left. */
export const afterStop = async (userId: string, done: Pick<Shipment, "id" | "destLat" | "destLng">): Promise<void> => {
  const from = await lastPoint(userId);
  const place = (await pinFinder())(done) ?? from;
  await change(
    userId,
    async (tx, driver, held) =>
      driver.currentShipmentId && !held.some((s) => s.id === driver.currentShipmentId)
        ? nearestOf(tx, driver, held, from ?? place)
        : undefined,
    place,
  );
};

const REROUTE_KM = 0.1;
const MAX_WAYS = 500;
const ways = new Map<string, { from: LatLng; way: DrivingRoute }>();

/**
 * The road from the driver to the buyer, for the people who may see the driver;
 * null for everyone else, and when no road is known. Asked anew after 100 m.
 */
export const wayFor = async (orderId: string, userId: string): Promise<DrivingRoute | null> => {
  const view = await getTrackingForUser(orderId, userId);
  if (!view) throw new ScanError(404, "Không tìm thấy thông tin vận chuyển");
  if (!view.lastLocation) return null;
  const from = { lat: view.lastLocation.lat, lng: view.lastLocation.lng };
  const known = ways.get(orderId);
  if (known && haversineKm(known.from, from) < REROUTE_KM) return known.way;
  const [s] = await getDb().select().from(shipments).where(eq(shipments.orderId, orderId));
  const pin = s && (await pinFinder())(s);
  const way = pin ? await drivingRoute(from, pin) : null;
  if (way) {
    if (ways.size >= MAX_WAYS) ways.clear();
    ways.set(orderId, { from, way });
  }
  return way;
};
