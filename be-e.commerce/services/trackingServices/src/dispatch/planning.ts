import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/client";
import { dispatchItems, dispatchOffers, dispatches, hubs, shipmentLegs, shipments, shippers } from "../db/schema";
import type { LatLng } from "../geo/osrm";
import { haversineKm } from "../gps/location";
import { ScanError, now } from "../services/shipments";
import { pinFinder } from "../services/shippers";
import { UUID, bad, insertNote, shortText, strings } from "./agent";
import { settledParcels } from "./auto";
import { MAX_CAPACITY, dispatchConfig } from "./config";
import { driverLocations, heldLegs, type DriverRow } from "./drivers";
import { activeCount, loadCandidates, openDispatchIn } from "./engine";
import { Db, Tx, pushChange, staffOf } from "./log";
import { stopOf, toldBy, type Told } from "./recall";
import { Courier, PlanKind, Stop, fairShare, fillVehicles, pickStops, planLastMile, roadKm, routeOf } from "./planner";
import type { Reason } from "./refusals";
import { LegKind, driverState, mayCarry } from "./rules";

// Plans for the dispatch assistant. The places stay here: it gets who takes which
// parcels, and whole kilometres.

const MAX_STOPS = 60;
const MAX_COURIERS = 25;
const MAX_REASON = 500;
const MAX_PER_REQUEST = 120;
const KM_PER_MIN = 25 / 60;
/** How far away someone is taken to be when their position is not known. */
const UNKNOWN_KM = 5;

type Shipment = typeof shipments.$inferSelect;
type Leg = typeof shipmentLegs.$inferSelect;
type HubRow = typeof hubs.$inferSelect;

export type Load = { orderIds: string[]; driverId: string; driverCode: string | null; km: number; minutes: number; late: number; /** What they answered when they lately declined, if that still counts. */ said: { reason: Reason; value: number | null } | null };
export type PlanJob = {
  hubId: string;
  hubName: string;
  legKind: LegKind;
  toHubName: string | null;
  count: number;
  clear: boolean;
  options: { kind: PlanKind; km: number; late: number; lateMin: number; loads: Load[] }[];
  /** To be sent out without a plan: no pin, or nobody on duty who could be planned for. */
  rest: string[];
  /** Nobody has room right now; better planned again when someone does. */
  later: string[];
};

const whole = (n: number) => Math.round(n);

/** What a driver has with them, and whether they can be asked at all. */
export type Person = { row: DriverRow; held: number; asked: boolean; at: LatLng | null; loading: { s: Shipment; leg: Leg }[]; out: { s: Shipment; leg: Leg }[] };

export const loadPeople = async (db: Db | Tx, hubIds: string[], headingTo: string[]): Promise<Person[]> => {
  const held = await heldLegs(db);
  const toward = new Set(held.filter((h) => h.leg.mode === "road" && headingTo.includes(h.leg.toHubId ?? "")).map((h) => h.leg.carrierId!));
  const all = await db.select().from(shippers).where(eq(shippers.onDuty, true)).orderBy(asc(shippers.userId));
  const rows = all.filter((r) => hubIds.includes(r.hubId) || toward.has(r.userId));
  const ids = rows.map((r) => r.userId);
  const open = ids.length
    ? await db.select({ id: dispatchOffers.driverId }).from(dispatchOffers).where(and(inArray(dispatchOffers.driverId, ids), eq(dispatchOffers.status, "open")))
    : [];
  const at = await driverLocations(ids);
  return rows.map((row) => {
    const mine = held.filter((h) => h.leg.carrierId === row.userId).map((h) => ({ s: h.shipment, leg: h.leg }));
    return {
      row,
      held: mine.length,
      asked: open.some((o) => o.id === row.userId),
      at: at.get(row.userId) ?? null,
      loading: mine.filter((h) => h.leg.status === "pending"),
      out: mine.filter((h) => h.leg.status !== "pending"),
    };
  });
};

export const roomOf = (p: Person) => (p.asked ? 0 : Math.max(0, p.row.capacity - p.held));

/** Who can be planned for after what they said lately, and with how much room; the rest is for next.ts. `toBuyers`: how far and which way matter too. */
export const withinLimits = (people: Person[], told: Map<string, Told>, when: Date, toBuyers = true): Person[] =>
  people.flatMap((p) => {
    const l = told.get(p.row.userId)?.limit;
    if (!l) return [p];
    if (l.out || (toBuyers && (l.area || l.maxKm !== undefined)) || (l.from ?? 0) > when.getTime()) return [];
    return [l.max === undefined ? p : { ...p, row: { ...p.row, capacity: Math.min(p.row.capacity, p.held + l.max) } }];
  });

type Pin = (s: { destLat: number | null; destLng: number | null }) => LatLng | null;

export const couriersOf = (hub: HubRow, people: Person[], pin: Pin, when: Date): Courier[] =>
  people
    .filter((p) => p.row.hubId === hub.id && p.row.kind === "shipper" && roomOf(p) > 0)
    // Someone with a parcel for another place is about to be gone for long.
    .filter((p) => [...p.loading, ...p.out].every(({ leg }) => (leg.mode === "last_mile" ? leg.fromHubId === hub.id : leg.toHubId === hub.id)))
    .map((p): Courier => {
      const pinned = (xs: Person["loading"]) => xs.flatMap(({ s, leg }) => (leg.mode === "last_mile" && pin(s) ? [stopOf(s, pin(s)!, when)] : []));
      const me = { id: p.row.userId, room: roomOf(p) };
      const fetching = [...p.loading, ...p.out].some(({ leg }) => leg.mode !== "last_mile");
      if (fetching) {
        const backKm = p.at ? roadKm(p.at, hub) : UNKNOWN_KM;
        return { ...me, backKm, backMin: backKm / KM_PER_MIN, loaded: [], second: true };
      }
      if (p.out.length === 0) {
        const backKm = p.loading.length > 0 ? 0 : p.at ? roadKm(p.at, hub) : UNKNOWN_KM;
        return { ...me, backKm, backMin: backKm / KM_PER_MIN, loaded: pinned(p.loading), second: false };
      }
      // Still has stops to make: comes back only after the last of them.
      const left = pinned(p.out);
      const trip = routeOf(p.at ?? hub, left, { ...me, room: left.length, backKm: 0, backMin: 0, loaded: [], second: false }, when.getTime());
      const last = left.find((s) => s.id === trip.stopIds[trip.stopIds.length - 1])?.at ?? p.at ?? hub;
      const backKm = roadKm(last, hub);
      const nearlyDone = driverState({ onDuty: true, held: p.held, loadBase: p.row.loadBase }, dispatchConfig().freeRatio) === "free";
      return { ...me, backKm, backMin: trip.minutes + backKm / KM_PER_MIN, loaded: pinned(p.loading), second: !nearlyDone };
    })
    .sort((a, b) => Number(a.second) - Number(b.second) || b.loaded.length - a.loaded.length || a.backKm - b.backKm || (a.id < b.id ? -1 : 1))
    .slice(0, MAX_COURIERS);

/** Promised soonest first; a time agreed with the buyer before everything else. */
const mostUrgent = (a: Stop, b: Stop) =>
  Number(b.appointment) - Number(a.appointment) || (a.due ?? Infinity) - (b.due ?? Infinity) || (a.id < b.id ? -1 : 1);

export const agentPlans = async (): Promise<{ jobs: PlanJob[] }> => {
  const db = getDb();
  const when = now();
  const pin = await pinFinder();
  const ready = await settledParcels(db);
  if (ready.length === 0) return { jobs: [] };
  const hubRows = new Map((await db.select().from(hubs)).map((h) => [h.id, h]));
  const kindOf = (leg: Leg): LegKind => (leg.fromHubId === null ? "pickup" : leg.mode === "last_mile" ? "last_mile" : "transfer");
  const hubOf = (leg: Leg) => (leg.fromHubId ?? leg.toHubId)!;
  const groups = new Map<string, typeof ready>();
  for (const r of ready) {
    const kind = kindOf(r.leg);
    const key = [hubOf(r.leg), kind, r.leg.toHubId, kind === "pickup" ? (r.s.sellerIds[0] ?? r.s.id) : ""].join("|");
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const people = await loadPeople(db, [...new Set(ready.map((r) => hubOf(r.leg)))], [...new Set(ready.flatMap((r) => r.leg.toHubId ?? []))]);
  const told = await toldBy(db, people.map((p) => p.row.userId));
  const codeOf = (id: string) => people.find((p) => p.row.userId === id)?.row.code ?? null;
  const saidBy = (id: string) => {
    const t = told.get(id);
    return t ? { reason: t.reason, value: t.value } : null;
  };
  // A driver answers one offer at a time, so nobody is planned for twice in one pass.
  const used = new Set<string>();

  const jobs: PlanJob[] = [];
  let budget = MAX_PER_REQUEST;
  const order: LegKind[] = ["last_mile", "transfer", "pickup"];
  for (const group of [...groups.values()].sort((a, b) => order.indexOf(kindOf(a[0].leg)) - order.indexOf(kindOf(b[0].leg)))) {
    // Planning is plain arithmetic; let other requests in between.
    await new Promise((r) => setImmediate(r));
    const { leg } = group[0];
    const legKind = kindOf(leg);
    const hub = hubRows.get(hubOf(leg))!;
    const free = people.filter((p) => !used.has(p.row.userId));
    const job: PlanJob = {
      hubId: hub.id,
      hubName: hub.name,
      legKind,
      toHubName: leg.toHubId ? hubRows.get(leg.toHubId)!.name : null,
      count: group.length,
      clear: true,
      options: [],
      rest: [],
      later: [],
    };
    if (legKind === "last_mile") {
      const stops = group.flatMap(({ s }) => (pin(s) ? [stopOf(s, pin(s)!, when)] : [])).sort(mostUrgent);
      const team = people.filter((p) => p.row.hubId === hub.id && p.row.kind === "shipper").length;
      const couriers = fairShare(couriersOf(hub, withinLimits(free, told, when), pin, when), stops.length, team);
      const here = couriers.filter((c) => !c.second);
      // Nobody at the hub: only what cannot wait is planned, with those who are out.
      const room = (here.length > 0 ? here : couriers).reduce((n, c) => n + c.room, 0);
      const now = pickStops(stops, room, Math.min(MAX_STOPS, budget), when.getTime()); // the others next time
      budget -= now.length;
      const plan = planLastMile(hub, now, couriers, when.getTime());
      job.clear = plan.clear;
      job.options = plan.options.map((o) => ({
        kind: o.kind,
        km: whole(o.km),
        late: o.late,
        lateMin: whole(o.lateMin),
        loads: o.trips.map((t) => ({
          orderIds: t.stopIds, driverId: t.courierId, driverCode: codeOf(t.courierId), km: whole(t.km), minutes: whole(t.minutes), late: t.lateIds.length, said: saidBy(t.courierId),
        })),
      }));
      job.rest = group.filter(({ s }) => !pin(s)).map(({ s }) => s.orderId);
      const planned = new Set(plan.options[0]?.trips.flatMap((t) => t.stopIds));
      const open = stops.map((s) => s.id).filter((id) => !planned.has(id));
      // Somebody is at work here, only full or answering another offer.
      // Where all of them set terms, the load is sent out so that next.ts can meet those.
      if (withinLimits(people, told, when).some((p) => p.row.hubId === hub.id && p.row.kind === "shipper")) job.later = open;
      else job.rest.push(...open);
      // Any of the options may be the one that is sent.
      for (const o of job.options) for (const l of o.loads) used.add(l.driverId);
    } else {
      const { s } = group[0];
      const goal = legKind === "pickup" && s.originLat !== null && s.originLng !== null ? { lat: s.originLat, lng: s.originLng } : hub;
      const plan = fillVehicles(
        group.map((r) => r.s.orderId),
        withinLimits(free, told, when, false)
          .filter((p) => mayCarry(legKind, { ownHub: p.row.hubId === hub.id, kind: p.row.kind, headingThere: p.row.hubId !== hub.id }))
          // Someone from elsewhere only when they are on the way to this very place.
          .filter((p) => p.row.hubId === hub.id || [...p.loading, ...p.out].some((h) => h.leg.toHubId === leg.toHubId && h.leg.mode === "road"))
          .map((p) => ({
            id: p.row.userId,
            room: roomOf(p),
            truck: legKind === "transfer" && p.row.kind === "truck",
            loadingSameWay: p.loading.some((h) => h.leg.toHubId === leg.toHubId && kindOf(h.leg) === legKind),
            busy: p.row.hubId !== hub.id || p.out.length > 0,
            km: p.at ? haversineKm(p.at, goal) : null,
          })),
      );
      if (plan.trips.length > 0) {
        job.options = [{
          kind: "balanced", km: 0, late: 0, lateMin: 0,
          loads: plan.trips.map((t) => ({ orderIds: t.ids, driverId: t.courierId, driverCode: codeOf(t.courierId), km: 0, minutes: 0, late: 0, said: saidBy(t.courierId) })),
        }];
        for (const t of plan.trips) used.add(t.courierId);
      }
      if (withinLimits(people, told, when, false).some((p) => p.row.hubId === hub.id)) job.later = plan.left;
      else job.rest = plan.left;
    }
    jobs.push(job);
  }
  return { jobs };
};

export type SplitPlan = { loads: { orderIds: string[]; driverId: string; driverCode: string | null }[]; left: string[] };

const stuckLoad = async (tx: Db | Tx, dispatchId: string, lock: boolean) => {
  if (!UUID.test(dispatchId)) throw new ScanError(404, "Không tìm thấy lượt giao việc");
  const q = tx.select().from(dispatches).where(eq(dispatches.id, dispatchId));
  const [d] = await (lock ? q.for("update") : q);
  if (!d) throw new ScanError(404, "Không tìm thấy lượt giao việc");
  return d;
};

/** Only the assistant's own loads, and only when nobody could take the whole of it now. */
const splittable = async (tx: Tx, d: typeof dispatches.$inferSelect): Promise<boolean> => {
  if (d.status !== "waiting" || d.createdBy !== "agent") return false;
  const size = await activeCount(tx, d.id);
  return (
    size > 1 &&
    !(await loadCandidates(tx, d)).some(
      (c) => c.onDuty && !c.unsuited && mayCarry(d.legKind, c) && c.capacity - c.held >= size && !c.past.some((p) => p.status === "declined"),
    )
  );
};

/** How a load nobody has room for could go in parts; null when it is not one, or when that would not help. */
export const splitPlan = async (dispatchId: string): Promise<SplitPlan | null> =>
  getDb().transaction(async (tx) => {
    const d = await stuckLoad(tx, dispatchId, false);
    if (!(await splittable(tx, d))) return null;
    const when = now();
    const pin = await pinFinder(tx);
    const parcels = await tx
      .select({ s: shipments })
      .from(dispatchItems)
      .innerJoin(shipments, eq(shipments.id, dispatchItems.shipmentId))
      .where(and(eq(dispatchItems.dispatchId, d.id), eq(dispatchItems.active, true)))
      .orderBy(asc(shipments.promisedAt), asc(shipments.orderId));
    const no = await tx
      .select({ id: dispatchOffers.driverId })
      .from(dispatchOffers)
      .where(and(eq(dispatchOffers.dispatchId, d.id), eq(dispatchOffers.status, "declined")));
    const people = (await loadPeople(tx, [d.hubId], d.toHubId ? [d.toHubId] : [])).filter((p) => !no.some((n) => n.id === p.row.userId));
    const told = await toldBy(tx, people.map((p) => p.row.userId), d.id);
    const codeOf = (id: string) => people.find((p) => p.row.userId === id)?.row.code ?? null;
    const [hub] = await tx.select().from(hubs).where(eq(hubs.id, d.hubId));
    let trips: { courierId: string; ids: string[] }[];
    if (d.legKind === "last_mile" && parcels.length <= MAX_STOPS && parcels.every(({ s }) => pin(s))) {
      const plan = planLastMile(hub, parcels.map(({ s }) => stopOf(s, pin(s)!, when)).sort(mostUrgent), couriersOf(hub, withinLimits(people, told, when), pin, when), when.getTime());
      trips = (plan.options[0]?.trips ?? []).map((t) => ({ courierId: t.courierId, ids: t.stopIds }));
    } else {
      const allowed = withinLimits(people, told, when, d.legKind === "last_mile").filter((p) => mayCarry(d.legKind, { ownHub: p.row.hubId === d.hubId, kind: p.row.kind, headingThere: p.row.hubId !== d.hubId }));
      trips = fillVehicles(
        parcels.map(({ s }) => s.orderId),
        allowed.map((p) => ({
          id: p.row.userId, room: roomOf(p), truck: d.legKind === "transfer" && p.row.kind === "truck", loadingSameWay: false,
          busy: p.row.hubId !== d.hubId || p.out.length > 0, km: p.at ? haversineKm(p.at, hub) : null,
        })),
      ).trips;
    }
    if (trips.length === 0) return null;
    const sent = new Set(trips.flatMap((t) => t.ids));
    return {
      loads: trips.map((t) => ({ orderIds: t.ids, driverId: t.courierId, driverCode: codeOf(t.courierId) })),
      left: parcels.map(({ s }) => s.orderId).filter((o) => !sent.has(o)),
    };
  });

/** Locks the parcels of a load, in the order everyone locks them, before its items are touched. */
export const lockParcels = async (tx: Tx, dispatchId: string): Promise<string[]> => {
  const of = () =>
    tx
      .select({ id: dispatchItems.shipmentId })
      .from(dispatchItems)
      .where(and(eq(dispatchItems.dispatchId, dispatchId), eq(dispatchItems.active, true)));
  const ids = (await of()).map((i) => i.id);
  if (ids.length === 0) return [];
  const parcels = await tx.select({ id: shipments.id, orderId: shipments.orderId }).from(shipments).where(inArray(shipments.id, ids)).orderBy(asc(shipments.orderId)).for("update");
  // One may have been taken back while we waited.
  const still = new Set((await of()).map((i) => i.id));
  return parcels.filter((p) => still.has(p.id)).map((p) => p.orderId);
};

/** Closes a load and opens these in its place. The caller holds the dispatch and its parcels. */
export const replaceLoad = async (
  tx: Tx,
  d: typeof dispatches.$inferSelect,
  loads: { orderIds: string[]; preferred?: string; /** What is over: not another try, but a "no" to these parcels still stands. */ rest?: boolean }[],
  why: string | null,
): Promise<string[]> => {
  // Closed the way agentGroup closes loads: no cancel in the log, which would mean the hub took them back.
  await tx.update(dispatchItems).set({ active: false }).where(and(eq(dispatchItems.dispatchId, d.id), eq(dispatchItems.active, true)));
  await tx.update(dispatches).set({ status: "cancelled", closedAt: now() }).where(eq(dispatches.id, d.id));
  await pushChange(tx, "agent_note", d.id, await staffOf(tx, [d.hubId]), d.id);
  const dispatchIds: string[] = [];
  for (const l of loads) {
    const view = await openDispatchIn(tx, {
      createdBy: "agent",
      orderIds: l.orderIds,
      preferred: l.preferred,
      part: { tries: l.rest ? Math.max(1, d.tries) : d.tries + 1, borrow: d.borrow },
      hubOf: async () => d.hubId,
      then: (t, fresh, v) =>
        insertNote(t, { hubId: d.hubId, dispatchId: fresh.id, driverId: null, kind: "auto_sent", data: { count: v.orderIds.length }, detail: why }),
    });
    dispatchIds.push(view.id);
  }
  return dispatchIds;
};

/** Replaces a load nobody has room for by smaller ones that together hold the same parcels. */
export const agentSplit = async (dispatchId: string, body: Record<string, unknown>): Promise<{ dispatchIds: string[] }> => {
  const why = shortText(body.detail, MAX_REASON) ?? null;
  if (!Array.isArray(body.loads) || body.loads.length < 2 || body.loads.length > 50) throw bad();
  const loads = body.loads.map((l: unknown) => {
    if (typeof l !== "object" || l === null) throw bad();
    const { orderIds, preferredDriverId } = l as Record<string, unknown>;
    return { orderIds: strings(orderIds, 1, MAX_CAPACITY), preferred: shortText(preferredDriverId, 128) };
  });
  const wanted = strings(loads.flatMap((l) => l.orderIds), 2, MAX_CAPACITY);
  return getDb().transaction(async (tx) => {
    const d = await stuckLoad(tx, dispatchId, true);
    if (!(await splittable(tx, d))) throw new ScanError(409, "Lượt này không cần chia nhỏ"); // i18n-ignore: only the assistant reads it
    const items = await lockParcels(tx, d.id);
    if (items.length !== wanted.length || !items.every((o) => wanted.includes(o))) {
      throw new ScanError(409, "Các kiện của lượt này đã thay đổi"); // i18n-ignore: only the assistant reads it
    }
    return { dispatchIds: await replaceLoad(tx, d, loads, why) };
  });
};
