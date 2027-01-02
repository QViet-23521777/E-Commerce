import { and, asc, desc, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { dispatchItems, dispatchLog, dispatchOffers, dispatches, hubs, shipmentLegs, shipments, shippers } from "../db/schema";
import { haversineKm } from "../gps/location";
import { slotPending } from "../routing/slots";
import { now } from "../services/shipments";
import { pinFinder } from "../services/shippers";
import { dispatchConfig } from "./config";
import { driverLocations, heldLegs, type DriverRow } from "./drivers";
import type { Db, Tx } from "./log";
import { Stop, roadKm } from "./planner";
import { Limit, LoadFacts, Reason, Refusal, Verdict, checkReason, factsOf, limitOf } from "./refusals";
import type { LegKind } from "./rules";
import { hubStaffing } from "./staffing";

// What drivers said lately, and whose drivers could help out.

/** A "no" and its reason stop counting after this long, or once the driver comes back on duty. */
export const RECALL_MS = 2 * 60 * 60 * 1000;
/** Loads taken before we say what someone usually takes. */
const MIN_HISTORY = 3;

type DispatchRow = typeof dispatches.$inferSelect;
type Shipment = typeof shipments.$inferSelect;
export type Told = { reason: Reason; limit: Limit; verdict: Verdict; usual: number | null; value: number | null; area: Refusal["area"]; at: Date };

export const stopOf = (s: Shipment, at: { lat: number; lng: number }, when: Date): Stop => {
  const agreed = slotPending(s, when);
  return {
    id: s.orderId,
    at,
    from: agreed ? s.redeliverFrom!.getTime() : null,
    due: (agreed ? s.redeliverTo : s.promisedAt)?.getTime() ?? null,
    appointment: agreed,
  };
};

export const parcelsOf = async (tx: Db | Tx, dispatchId: string): Promise<Shipment[]> =>
  (
    await tx
      .select({ s: shipments })
      .from(dispatchItems)
      .innerJoin(shipments, eq(shipments.id, dispatchItems.shipmentId))
      .where(and(eq(dispatchItems.dispatchId, dispatchId), eq(dispatchItems.active, true)))
      .orderBy(asc(shipments.promisedAt), asc(shipments.orderId))
  ).map((r) => r.s);

/** The load in numbers. Parcels without a place count, but lie in no direction; nor does a load for one shop or hub. */
export const loadOf = async (tx: Db | Tx, d: Pick<DispatchRow, "id" | "hubId" | "legKind">, when: Date) => {
  const pin = await pinFinder(tx);
  const parcels = await parcelsOf(tx, d.id);
  const [hub] = await tx.select().from(hubs).where(eq(hubs.id, d.hubId));
  const stops = parcels.flatMap((s) => (d.legKind === "last_mile" && pin(s) ? [stopOf(s, pin(s)!, when)] : []));
  const facts: LoadFacts = { ...factsOf(hub, stops, when.getTime()), count: parcels.length };
  return { hub, parcels, stops, facts };
};

/** How many parcels each of them takes at once, as a rule. */
export const usualOf = async (tx: Db | Tx, ids: string[], legKind: LegKind): Promise<Map<string, number>> => {
  if (ids.length === 0) return new Map();
  const found = await tx
    .select({ driverId: dispatches.driverId, n: sql<number>`count(${dispatchItems.id})::int` })
    .from(dispatches)
    .innerJoin(dispatchItems, eq(dispatchItems.dispatchId, dispatches.id))
    .where(
      and(
        inArray(dispatches.driverId, ids),
        eq(dispatches.status, "accepted"),
        eq(dispatches.legKind, legKind),
        gt(dispatches.closedAt, new Date(now().getTime() - 30 * 24 * 60 * 60 * 1000)),
      ),
    )
    .groupBy(dispatches.id);
  const sizes = new Map<string, number[]>();
  for (const r of found) sizes.set(r.driverId!, [...(sizes.get(r.driverId!) ?? []), r.n]);
  return new Map([...sizes].filter(([, xs]) => xs.length >= MIN_HISTORY).map(([id, xs]) => [id, xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]]));
};

export const judge = async (tx: Tx, d: DispatchRow, driver: DriverRow, r: Refusal) => {
  const { facts } = await loadOf(tx, d, now());
  const usual = (await usualOf(tx, [driver.userId], d.legKind)).get(driver.userId) ?? null;
  return { ...facts, usual, verdict: checkReason(r, facts, usual, driver.capacity) };
};

/** How many parcels of this load were also in those other loads, by load. */
const sharedWith = async (tx: Db | Tx, dispatchId: string, others: string[]): Promise<{ size: number; shared: Map<string, number> }> => {
  const ids = (await parcelsOf(tx, dispatchId)).map((p) => p.id);
  if (ids.length === 0 || others.length === 0) return { size: ids.length, shared: new Map() };
  const found = await tx
    .select({ id: dispatchItems.dispatchId, n: sql<number>`count(DISTINCT ${dispatchItems.shipmentId})::int` })
    .from(dispatchItems)
    .where(and(inArray(dispatchItems.dispatchId, others), inArray(dispatchItems.shipmentId, ids)))
    .groupBy(dispatchItems.dispatchId);
  return { size: ids.length, shared: new Map(found.map((f) => [f.id, f.n])) };
};

/**
 * The latest reason each of them gave, unless they came back on duty since.
 * For a load, what they said about most of its parcels goes before what they
 * said later about others; only being away counts for every load.
 */
export const toldBy = async (tx: Db | Tx, ids: string[], dispatchId?: string): Promise<Map<string, Told>> => {
  if (ids.length === 0) return new Map();
  const since = new Date(now().getTime() - RECALL_MS);
  const said = await tx
    .select()
    .from(dispatchOffers)
    .where(and(inArray(dispatchOffers.driverId, ids), eq(dispatchOffers.status, "declined"), isNotNull(dispatchOffers.reason), gt(dispatchOffers.answeredAt, since)))
    .orderBy(asc(dispatchOffers.answeredAt));
  const back = await backOnDuty(tx, [...new Set(said.map((o) => o.driverId))]);
  const about = dispatchId && said.length > 0 ? await sharedWith(tx, dispatchId, [...new Set(said.map((o) => o.dispatchId))]) : null;
  const out = new Map<string, Told>();
  const most = new Map<string, number>();
  for (const o of said) {
    if (!o.reasonFacts || (back.get(o.driverId)?.getTime() ?? 0) > o.answeredAt!.getTime()) continue;
    const { verdict, usual } = o.reasonFacts;
    const r: Refusal = { reason: o.reason!, value: o.reasonValue, area: o.reasonArea, at: o.answeredAt!.getTime() };
    const limit = limitOf(r, o.reasonFacts, verdict);
    const shared = about?.shared.get(o.dispatchId) ?? 0;
    const same = about && shared * 2 >= about.size ? shared : 0;
    const away = limit.out || (limit.from ?? 0) > now().getTime();
    if (same < (most.get(o.driverId) ?? 0) && !away) continue;
    most.set(o.driverId, same);
    out.set(o.driverId, { ...r, limit, verdict, usual, at: o.answeredAt! });
  }
  return out;
};

const backOnDuty = async (tx: Db | Tx, ids: string[]): Promise<Map<string, Date>> => {
  if (ids.length === 0) return new Map();
  const found = await tx
    .select({ id: dispatchLog.driverId, at: dispatchLog.createdAt })
    .from(dispatchLog)
    .where(and(inArray(dispatchLog.driverId, ids), eq(dispatchLog.type, "duty_on"), gt(dispatchLog.createdAt, new Date(now().getTime() - RECALL_MS))))
    .orderBy(asc(dispatchLog.createdAt));
  return new Map(found.map((r) => [r.id!, r.at]));
};

/** Who lately said no to a load with any of these parcels in it. */
export const refusedThese = async (tx: Db | Tx, shipmentIds: string[]): Promise<Set<string>> => {
  if (shipmentIds.length === 0) return new Set();
  const found = await tx
    .selectDistinct({ id: dispatchOffers.driverId, at: dispatchOffers.answeredAt })
    .from(dispatchOffers)
    .innerJoin(dispatchItems, eq(dispatchItems.dispatchId, dispatchOffers.dispatchId))
    .where(and(inArray(dispatchItems.shipmentId, shipmentIds), eq(dispatchOffers.status, "declined"), gt(dispatchOffers.answeredAt, new Date(now().getTime() - RECALL_MS))));
  const back = await backOnDuty(tx, [...new Set(found.map((f) => f.id))]);
  return new Set(found.filter((f) => (back.get(f.id)?.getTime() ?? 0) <= f.at!.getTime()).map((f) => f.id));
};

export type Lender = { row: DriverRow; hubKm: number; room: number; helping: boolean };

/** All they have to do is fetch parcels of this hub for its buyers, and they have not left with them yet. */
export const fetchesOnlyFor = (hubId: string, legs: { leg: { mode: string; status: string; fromHubId: string | null } }[]): boolean =>
  legs.length > 0 && legs.every(({ leg }) => leg.mode === "last_mile" && leg.status === "pending" && leg.fromHubId === hubId);

/**
 * Free shippers of nearby hubs whose own hub still has room for all its buyers'
 * parcels without them. Someone already out for another hub adds nothing to
 * theirs, and neither does someone who stopped for today. Whoever is already
 * fetching parcels at this hub may take more.
 */
export const lendersFor = async (tx: Db | Tx, hubId: string): Promise<Lender[]> => {
  const all = await tx.select().from(hubs);
  const home = all.find((h) => h.id === hubId)!;
  const { borrowKm } = dispatchConfig();
  const near = new Map(all.filter((h) => h.id !== hubId && roadKm(home, h) <= borrowKm).map((h) => [h.id, roadKm(home, h)]));
  if (near.size === 0) return [];
  const people = await tx.select().from(shippers).where(and(inArray(shippers.hubId, [...near.keys()]), eq(shippers.kind, "shipper"), eq(shippers.onDuty, true)));
  const ids = people.map((p) => p.userId);
  if (ids.length === 0) return [];
  const held = await heldLegs(tx, ids);
  const open = await tx
    .select({ id: dispatchOffers.driverId, hubId: dispatches.hubId })
    .from(dispatchOffers)
    .innerJoin(dispatches, eq(dispatches.id, dispatchOffers.dispatchId))
    .where(and(inArray(dispatchOffers.driverId, ids), eq(dispatchOffers.status, "open")));
  const told = await toldBy(tx, ids);
  const roomAtHome = (p: DriverRow) => {
    const mine = held.filter((h) => h.leg.carrierId === p.userId);
    const away = mine.some((h) => h.leg.mode === "last_mile" && h.leg.fromHubId !== p.hubId) || open.some((o) => o.id === p.userId && o.hubId !== p.hubId);
    return away || told.get(p.userId)?.limit.out ? 0 : Math.max(0, p.capacity - mine.length);
  };
  const need = new Map((await hubStaffing(tx, [...near.keys()])).map((h) => [h.hubId, h.toBuyer]));
  const legsOf = (p: DriverRow) => held.filter((h) => h.leg.carrierId === p.userId);
  const helping = (p: DriverRow) => fetchesOnlyFor(hubId, legsOf(p));
  return people
    .filter((p) => (legsOf(p).length === 0 || (helping(p) && legsOf(p).length < p.capacity)) && !open.some((o) => o.id === p.userId) && !told.get(p.userId)?.limit.out)
    .filter((p) => helping(p) || people.filter((o) => o.hubId === p.hubId && o !== p).reduce((n, o) => n + roomAtHome(o), 0) >= (need.get(p.hubId) ?? 0))
    .map((row) => ({ row, hubKm: near.get(row.hubId)!, room: row.capacity - legsOf(row).length, helping: helping(row) }))
    .sort((a, b) => Number(b.helping) - Number(a.helping) || a.hubKm - b.hubKm || (a.row.userId < b.row.userId ? -1 : 1));
};

/** Kilometres from where they are to this hub, or from their own hub when nobody knows. */
export const lenderKm = async (ls: Lender[], hub: { lat: number; lng: number }): Promise<Map<string, number>> => {
  const at = await driverLocations(ls.map((l) => l.row.userId));
  return new Map(ls.map((l) => [l.row.userId, at.get(l.row.userId) ? haversineKm(at.get(l.row.userId)!, hub) : l.hubKm]));
};

/** The hub whose parcels this driver has to fetch or is bringing round, when it is not their own. */
export const workHubOf = async (tx: Db | Tx, userId: string): Promise<typeof hubs.$inferSelect | null> => {
  const [row] = await tx
    .select({ hub: hubs })
    .from(shipmentLegs)
    .innerJoin(hubs, eq(hubs.id, shipmentLegs.fromHubId))
    .innerJoin(shippers, eq(shippers.userId, shipmentLegs.carrierId))
    .where(and(eq(shipmentLegs.carrierId, userId), eq(shipmentLegs.mode, "last_mile"), inArray(shipmentLegs.status, ["pending", "in_transit"]), sql`${shipmentLegs.fromHubId} <> ${shippers.hubId}`))
    .orderBy(desc(shipmentLegs.status))
    .limit(1);
  return row?.hub ?? null;
};
