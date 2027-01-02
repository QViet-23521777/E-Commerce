import { and, asc, count, eq, gt, inArray, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { dispatchItems, dispatchOffers, dispatches, shipmentLegs, shipments, shippers } from "../db/schema";
import { GpsPoint, GpsStore, getGpsStore } from "../gps/store";
import { ScanError, now } from "../services/shipments";
import { Db, Tx, addLog } from "./log";
import type { DriverKind } from "./rules";

export type DriverRow = typeof shippers.$inferSelect;

const NOT_A_DRIVER = "Bạn không còn là shipper của kho";
const CODE_LOCK = 714_001;
const PREFIX: Record<DriverKind, string> = { shipper: "SP", truck: "XT" };

/** True for a Postgres unique violation, however deep the driver wrapped it. */
export const isUniqueViolation = (e: unknown): boolean => {
  for (let x = e as { code?: unknown; cause?: unknown } | undefined; x; x = x.cause as typeof x) {
    if (x.code === "23505") return true;
  }
  return false;
};

/** Legs a driver accepted and has not finished. */
const heldWhere = (userIds?: string[]) =>
  and(
    userIds ? inArray(shipmentLegs.carrierId, userIds) : sql`${shipmentLegs.carrierId} IS NOT NULL`,
    isNull(shipmentLegs.carrierDoneAt),
    ne(shipmentLegs.status, "done"),
    notInArray(shipments.status, ["delivered", "cancelled"]),
  );

export const heldLegs = async (db: Db | Tx, userIds?: string[]) => {
  if (userIds?.length === 0) return [];
  return db
    .select({ leg: shipmentLegs, shipment: shipments })
    .from(shipmentLegs)
    .innerJoin(shipments, eq(shipments.id, shipmentLegs.shipmentId))
    .where(heldWhere(userIds))
    .orderBy(asc(shipments.createdAt), asc(shipments.id));
};

/** Drivers already bringing something to this hub by road. */
export const driversHeadingTo = async (db: Db | Tx, hubId: string): Promise<string[]> =>
  (
    await db
      .selectDistinct({ userId: shipmentLegs.carrierId })
      .from(shipmentLegs)
      .innerJoin(shipments, eq(shipments.id, shipmentLegs.shipmentId))
      .where(and(heldWhere(), eq(shipmentLegs.toHubId, hubId), eq(shipmentLegs.mode, "road")))
  ).map((r) => r.userId!);

export const heldCounts = async (db: Db | Tx, userIds?: string[]): Promise<Map<string, number>> => {
  if (userIds?.length === 0) return new Map();
  const found = await db
    .select({ userId: shipmentLegs.carrierId, n: count() })
    .from(shipmentLegs)
    .innerJoin(shipments, eq(shipments.id, shipmentLegs.shipmentId))
    .where(heldWhere(userIds))
    .groupBy(shipmentLegs.carrierId);
  return new Map(found.map((r) => [r.userId!, r.n]));
};

/**
 * Lowest unused temporary code. Drivers may pick any code, so counting up from
 * the highest would let one of them break everyone after. Holds a lock until
 * the transaction ends so two drivers never get the same one.
 */
export const nextCode = async (tx: Tx, kind: DriverKind): Promise<string> => {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${CODE_LOCK})`);
  const { rows } = await tx.execute<{ code: string }>(sql`
    SELECT code FROM (
      SELECT n, ${PREFIX[kind]}::text || '-' || lpad(n::text, greatest(3, length(n::text)), '0') AS code
      FROM generate_series(1, (SELECT count(*) + 1 FROM shippers)) n
    ) c WHERE NOT EXISTS (SELECT 1 FROM shippers s WHERE s.code = c.code) ORDER BY n LIMIT 1`);
  return rows[0].code;
};

/** Gives a code to every driver without one (rows written by an older image). */
export const ensureDriverCodes = async (): Promise<number> => {
  const missing = await getDb()
    .select({ userId: shippers.userId, kind: shippers.kind })
    .from(shippers)
    .where(isNull(shippers.code))
    .orderBy(asc(shippers.userId));
  for (const d of missing) {
    await getDb().transaction(async (tx) => {
      const code = await nextCode(tx, d.kind);
      await tx.update(shippers).set({ code }).where(and(eq(shippers.userId, d.userId), isNull(shippers.code)));
    });
  }
  return missing.length;
};

class LockAgain extends Error {}

/** Dispatches that still involve this driver: an open offer, or a load they accepted. */
const dispatchIdsOf = async (tx: Tx, userId: string): Promise<string[]> => {
  const offered = tx
    .select({ id: dispatchOffers.dispatchId })
    .from(dispatchOffers)
    .where(and(eq(dispatchOffers.driverId, userId), eq(dispatchOffers.status, "open")));
  const accepted = tx
    .select({ id: dispatches.id })
    .from(dispatches)
    .innerJoin(dispatchItems, and(eq(dispatchItems.dispatchId, dispatches.id), eq(dispatchItems.active, true)))
    .where(and(eq(dispatches.driverId, userId), eq(dispatches.status, "accepted")));
  return (await offered.union(accepted)).map((r) => r.id).sort();
};

/**
 * The only way to change a driver who may be part of a dispatch. Row locks go
 * dispatches, then the driver, then (in `fn`) parcels: the same order as
 * accepting an offer, so the two can never wait for each other.
 */
export const lockDriver = async <T>(userId: string, fn: (tx: Tx, driver: DriverRow) => Promise<T>): Promise<T> => {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await getDb().transaction(async (tx) => {
        const ids = await dispatchIdsOf(tx, userId);
        if (ids.length > 0) {
          await tx.select({ id: dispatches.id }).from(dispatches).where(inArray(dispatches.id, ids)).orderBy(asc(dispatches.id)).for("update");
        }
        const [driver] = await tx.select().from(shippers).where(eq(shippers.userId, userId)).for("update");
        if (!driver) throw new ScanError(403, NOT_A_DRIVER);
        // An offer may have arrived while we waited; its dispatch is not locked yet.
        const after = await dispatchIdsOf(tx, userId);
        if (after.some((id) => !ids.includes(id))) throw new LockAgain();
        return fn(tx, driver);
      });
    } catch (e) {
      if (!(e instanceof LockAgain)) throw e;
    }
  }
  throw new ScanError(409, "Hãy thử lại");
};

/** Withdraws the driver's open offer; the dispatch loop asks the next person. Call inside lockDriver. */
export const closeOffersOf = async (tx: Tx, driverId: string): Promise<void> => {
  await tx
    .update(dispatchOffers)
    .set({ status: "cancelled", answeredAt: now() })
    .where(and(eq(dispatchOffers.driverId, driverId), eq(dispatchOffers.status, "open")));
};

/** Refuses a kind or capacity that contradicts what the driver carries right now. Call inside lockDriver. */
export const checkDriverChange = async (
  tx: Tx,
  driver: DriverRow,
  change: { kind?: DriverKind; capacity?: number },
): Promise<void> => {
  const held = await heldLegs(tx, [driver.userId]);
  if (change.kind === "truck" && driver.kind !== "truck" && held.some((h) => h.leg.mode === "last_mile")) {
    throw new ScanError(409, "Người này còn đơn giao tới khách nên chưa đổi sang xe hàng được");
  }
  if (change.capacity !== undefined && change.capacity < held.length) {
    throw new ScanError(409, `Người này đang giữ ${held.length} kiện, sức chở không thể thấp hơn`);
  }
};

/**
 * Loads waiting for someone who said when they can go are looked at again: those
 * of these hubs, and with `lendable` those of any hub that has not asked around
 * yet. Skips those being changed, as the caller holds other locks.
 */
export const endWaits = async (tx: Tx, hubIds: string[], lendable = false): Promise<void> => {
  const waiting = await tx
    .select({ id: dispatches.id })
    .from(dispatches)
    .where(
      and(
        eq(dispatches.status, "waiting"),
        gt(dispatches.nextAt, now()),
        or(inArray(dispatches.hubId, hubIds), inArray(dispatches.toHubId, hubIds), and(lendable ? undefined : sql`false`, eq(dispatches.legKind, "last_mile"), eq(dispatches.borrow, false))),
      ),
    )
    .for("update", { skipLocked: true });
  if (waiting.length > 0) await tx.update(dispatches).set({ nextAt: null }).where(inArray(dispatches.id, waiting.map((d) => d.id)));
};

export const setDuty = (userId: string, on: boolean): Promise<DriverRow> =>
  lockDriver(userId, async (tx, driver) => {
    if (!on) await closeOffersOf(tx, userId);
    // Someone is behind the account after all, so it stops answering by itself.
    const [row] = await tx
      .update(shippers)
      .set({ onDuty: on, autoAccept: false })
      .where(eq(shippers.userId, userId))
      .returning();
    if (driver.onDuty !== on) await addLog(tx, { type: on ? "duty_on" : "duty_off", hubId: driver.hubId, driverId: userId, at: now() });
    if (driver.onDuty !== on && on) await endWaits(tx, [driver.hubId], true);
    return row;
  });

const clean = (v: unknown, max: number, label: string, upper = false): string => {
  const text = typeof v === "string" ? v.trim() : "";
  if (!text || text.length > max || text.includes("\0")) throw new ScanError(400, `${label} cần từ 1 đến ${max} ký tự`); // i18n-ignore: label-joining template; the three concrete label sentences live in the tracking catalog
  return upper ? text.toUpperCase() : text;
};

export const updateProfile = async (
  userId: string,
  p: { code?: string; plate?: string; vehicleType?: string },
): Promise<DriverRow> => {
  const next = {
    ...(p.code !== undefined ? { code: clean(p.code, 20, "Mã số", true) } : {}),
    ...(p.plate !== undefined ? { plate: clean(p.plate, 20, "Biển số", true) } : {}),
    ...(p.vehicleType !== undefined ? { vehicleType: clean(p.vehicleType, 40, "Loại xe") } : {}),
  };
  if (Object.keys(next).length === 0) throw new ScanError(400, "Không có gì để cập nhật");
  try {
    return await getDb().transaction(async (tx) => {
      const [driver] = await tx.select().from(shippers).where(eq(shippers.userId, userId)).for("update");
      if (!driver) throw new ScanError(403, NOT_A_DRIVER);
      const changes = Object.fromEntries(
        (Object.entries(next) as [keyof typeof next, string][])
          .filter(([k, to]) => driver[k] !== to)
          .map(([k, to]) => [k, { from: driver[k], to }]),
      );
      if (Object.keys(changes).length === 0) return driver;
      const [row] = await tx.update(shippers).set(next).where(eq(shippers.userId, userId)).returning();
      await addLog(tx, { type: "profile_changed", hubId: driver.hubId, driverId: userId, data: { changes } });
      return row;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new ScanError(409, "Mã số này đã có người dùng");
    throw e;
  }
};

const inRange = (v: unknown, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max;

/** The driver's own position, whatever they carry. Kept only while they are on duty. */
export const saveDriverLocation = async (
  userId: string,
  p: { lat: number; lng: number; accuracy?: number | null },
): Promise<void> => {
  if (!inRange(p.lat, 90) || !inRange(p.lng, 180)) throw new ScanError(400, "Toạ độ không hợp lệ");
  const accuracy = p.accuracy ?? null;
  if (accuracy !== null && !(inRange(accuracy, Infinity) && accuracy >= 0)) throw new ScanError(400, "Toạ độ không hợp lệ");
  const [driver] = await getDb().select({ onDuty: shippers.onDuty }).from(shippers).where(eq(shippers.userId, userId));
  if (!driver) throw new ScanError(403, NOT_A_DRIVER);
  if (!driver.onDuty) return;
  try {
    await getGpsStore().setDriver(userId, { lat: p.lat, lng: p.lng, accuracy, at: now().toISOString() });
  } catch (err) {
    console.error("[tracking] gps store failed:", (err as Error).message);
    throw new ScanError(503, "Không cập nhật được vị trí, thử lại sau");
  }
};

// A hanging Redis costs a second per call, so after a failure it rests a while.
const STORE_REST_MS = 5_000;
let resting: { store: GpsStore; until: number } | null = null;

/** Positions from the last ten minutes. Without Redis nobody has one, and offers go out unranked. */
export const driverLocations = async (userIds: string[]): Promise<Map<string, GpsPoint>> => {
  const store = getGpsStore();
  if (userIds.length === 0 || (resting?.store === store && Date.now() < resting.until)) return new Map();
  try {
    const found = await store.getDrivers(userIds);
    resting = null;
    return found;
  } catch (err) {
    if (resting?.store !== store) console.error("[tracking] driver positions unavailable:", (err as Error).message);
    resting = { store, until: Date.now() + STORE_REST_MS };
    return new Map();
  }
};
