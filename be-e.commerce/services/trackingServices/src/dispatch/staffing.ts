import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { agentNotes, hubs, shipmentLegs, shipments, shippers } from "../db/schema";
import { ScanError, currentSeq, now } from "../services/shipments";
import { UUID, bad, insertNote, lastHubNoteAt } from "./agent";
import { heldCounts, type DriverRow } from "./drivers";
import type { Db, Tx } from "./log";

// Whether each hub has the people for what it must move in the next day. It
// counts parcels that exist; only `expected` is a guess, and it comes from the
// assistant (agent-demo/src/forecast.ts), which is off by default.

const AHEAD_MS = 24 * 60 * 60 * 1000;
/** The hub is told about a shortage once in this time; a guess is also forgotten after it. */
export const FORECAST_MS = 3 * 60 * 60 * 1000;
const HISTORY_DAYS = 28;
const MAX_EXPECTED = 1000;

/** Not enough shippers for the buyers' parcels, or not enough drivers of any kind for all of them. */
export type Lack = "shipper" | "driver" | null;
type Need = { toBuyer: number; onward: number; pickup: number };
type Room = { shipperRoom: number; truckRoom: number };
export type Staffing = Need &
  Room & {
    hubId: string;
    hubCode: string;
    hubName: string;
    /** Whether it delivers to buyers at all. */
    delivers: boolean;
    shippers: number;
    shippersOn: number;
    lacks: Lack;
    /** A hub that delivers to buyers has nobody left to do it. */
    noShipper: boolean;
  };

export const lackOf = (n: Need & Room, expected = 0): Lack => {
  if (n.toBuyer > n.shipperRoom) return "shipper";
  return n.toBuyer + n.onward + n.pickup + expected > n.shipperRoom + n.truckRoom ? "driver" : null;
};

/** The room this driver adds right now. */
export const roomOf = (d: Pick<DriverRow, "kind" | "onDuty" | "capacity">, held: number): Room => {
  const room = d.onDuty ? Math.max(0, d.capacity - held) : 0;
  return d.kind === "shipper" ? { shipperRoom: room, truckRoom: 0 } : { shipperRoom: 0, truckRoom: room };
};

export const hubStaffing = async (db: Db | Tx, hubIds?: string[]): Promise<Staffing[]> => {
  const places = await db.select().from(hubs).where(hubIds ? inArray(hubs.id, hubIds) : undefined).orderBy(asc(hubs.code));
  const drivers = await db.select().from(shippers).where(hubIds ? inArray(shippers.hubId, hubIds) : undefined);
  const held = await heldCounts(db, drivers.map((d) => d.userId));
  const open = await db
    .select({ s: shipments, leg: shipmentLegs })
    .from(shipments)
    .innerJoin(shipmentLegs, eq(shipmentLegs.shipmentId, shipments.id))
    .where(and(notInArray(shipments.status, ["delivered", "cancelled"]), isNull(shipments.simSpeed)));
  const legsOf = new Map<string, typeof open>();
  for (const r of open) legsOf.set(r.s.id, [...(legsOf.get(r.s.id) ?? []), r]);

  const need = new Map<string, Need>();
  const add = (hubId: string | null, what: keyof Need) => {
    if (!hubId) return;
    const n = need.get(hubId) ?? { toBuyer: 0, onward: 0, pickup: 0 };
    n[what]++;
    need.set(hubId, n);
  };
  const soon = now().getTime() + AHEAD_MS;
  for (const legs of legsOf.values()) {
    const { s } = legs[0];
    const seq = currentSeq(s);
    const leg = legs.find((r) => r.leg.seq === seq)?.leg;
    if (!leg) continue;
    if (s.status === "created") {
      if (!leg.carrierId) add(leg.toHubId, "pickup");
      continue;
    }
    // At a hub this leg itself waits for someone; on the road the next one will, once the parcel is there.
    let next = s.status === "at_hub" ? leg : undefined;
    if (leg.status === "in_transit" && leg.departedAt && leg.departedAt.getTime() + leg.plannedMin * 60_000 <= soon) {
      next = legs.find((r) => r.leg.seq === seq + 1)?.leg;
    }
    if (!next || next.carrierId || next.status !== "pending") continue;
    if (next.mode === "last_mile") add(next.fromHubId, "toBuyer");
    else if (next.mode === "road") add(next.fromHubId, "onward");
  }

  return places.map((h) => {
    const mine = drivers.filter((d) => d.hubId === h.id);
    const rooms = mine.map((d) => roomOf(d, held.get(d.userId) ?? 0));
    const own = mine.filter((d) => d.kind === "shipper");
    const row = {
      ...(need.get(h.id) ?? { toBuyer: 0, onward: 0, pickup: 0 }),
      shipperRoom: rooms.reduce((n, r) => n + r.shipperRoom, 0),
      truckRoom: rooms.reduce((n, r) => n + r.truckRoom, 0),
    };
    return {
      hubId: h.id,
      hubCode: h.code,
      hubName: h.name,
      ...row,
      delivers: h.type === "delivery",
      shippers: own.length,
      shippersOn: own.filter((d) => d.onDuty).length,
      lacks: lackOf(row),
      noShipper: h.type === "delivery" && own.length === 0,
    };
  });
};

/** Hubs an admin should send people to, those without any shipper first. */
export const adminStaffing = async (): Promise<Staffing[]> =>
  (await hubStaffing(getDb())).filter((s) => s.noShipper || s.lacks).sort((a, b) => Number(b.noShipper) - Number(a.noShipper));

export type History = {
  /** Days with at least one parcel, and days since the first one. */
  days: number;
  span: number;
  total: number;
  /** Parcels that came to need a driver in each hour of the day, Vietnam time. */
  byHour: number[];
};

/** Numbers only: no order, buyer or place leaves the server here. */
export const agentForecast = async (): Promise<{ hour: number; hubs: (Staffing & { history: History | null })[] }> => {
  const db = getDb();
  const since = new Date(now().getTime() - HISTORY_DAYS * 86_400_000);
  const { rows } = await db.execute<{ hub_id: string; day: string; ago: number; hour: number; n: number }>(sql`
    SELECT hub_id, (t AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS day,
      ((${now()}::timestamptz AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - (t AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)::int AS ago,
      extract(hour FROM t AT TIME ZONE 'Asia/Ho_Chi_Minh')::int AS hour, count(*)::int AS n
    FROM (
      SELECT l.to_hub_id AS hub_id, s.created_at AS t FROM shipments s
        JOIN shipment_legs l ON l.shipment_id = s.id AND l.seq = 1 WHERE s.sim_speed IS NULL
      UNION ALL
      SELECT e.hub_id, e.occurred_at FROM tracking_events e
        JOIN shipments s ON s.id = e.shipment_id WHERE e.type = 'arrived_hub' AND s.sim_speed IS NULL
    ) x WHERE hub_id IS NOT NULL AND t > ${since}::timestamptz AND t <= ${now()}::timestamptz
    GROUP BY 1, 2, 3, 4`);
  const found = new Map<string, History & { seen: Set<string> }>();
  for (const r of rows) {
    const h = found.get(r.hub_id) ?? { days: 0, span: 0, total: 0, byHour: Array<number>(24).fill(0), seen: new Set<string>() };
    h.byHour[r.hour] += r.n;
    h.total += r.n;
    h.seen.add(r.day);
    h.days = h.seen.size;
    h.span = Math.max(h.span, r.ago + 1);
    found.set(r.hub_id, h);
  }
  const hour = (now().getUTCHours() + 7) % 24;
  return {
    hour,
    hubs: (await hubStaffing(db)).map((s) => {
      const h = found.get(s.hubId);
      return { ...s, history: h ? { days: h.days, span: h.span, total: h.total, byHour: h.byHour } : null };
    }),
  };
};

/** Tells a hub it will be short of people, if that is true now and it was not told lately. */
export const tellForecast = async (body: Record<string, unknown>): Promise<{ told: boolean }> => {
  const { hubId, expected = 0 } = body;
  if (typeof hubId !== "string" || !UUID.test(hubId)) throw bad();
  if (typeof expected !== "number" || !Number.isInteger(expected) || expected < 0 || expected > MAX_EXPECTED) throw bad();
  return getDb().transaction(async (tx) => {
    // Locked, so two calls at once cannot both tell it.
    const [hub] = await tx.select({ id: hubs.id }).from(hubs).where(eq(hubs.id, hubId)).for("no key update");
    if (!hub) throw new ScanError(404, "Không tìm thấy kho"); // i18n-ignore: only the assistant reads it
    const [s] = await hubStaffing(tx, [hubId]);
    if (!lackOf(s, expected) || (await lastHubNoteAt(tx, hubId, "forecast", FORECAST_MS))) return { told: false };
    await insertNote(tx, { hubId, dispatchId: null, driverId: null, kind: "forecast", data: expected > 0 ? { expected } : {}, detail: null });
    return { told: true };
  });
};

/** A forecast note as it stands now, or null once the hub has enough people. */
export const forecastNow = async (
  db: Db | Tx,
  note: Pick<typeof agentNotes.$inferSelect, "hubId" | "data" | "createdAt">,
): Promise<Record<string, unknown> | null> => {
  const [s] = await hubStaffing(db, [note.hubId]);
  const fresh = note.createdAt.getTime() > now().getTime() - FORECAST_MS;
  const expected = fresh && typeof note.data.expected === "number" ? note.data.expected : 0;
  const lacks = lackOf(s, expected);
  if (!lacks) return null;
  const { toBuyer, onward, pickup, shippersOn } = s;
  return { toBuyer, onward, pickup, shippersOn, lacks, ...(expected > 0 ? { expected } : {}) };
};
