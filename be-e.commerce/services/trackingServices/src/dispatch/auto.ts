import { createHash } from "crypto";
import { and, asc, eq, exists, inArray, isNull, ne, notExists, or, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { dispatchItems, dispatchLog, dispatches, shipmentLegs, shipments, shippers } from "../db/schema";
import { ScanError, now } from "../services/shipments";
import { pinFinder } from "../services/shippers";
import { bad, insertNote, lastNoteAt, shortText } from "./agent";
import { heldLegs } from "./drivers";
import { activeCount, loadCandidates, openDispatch, retryLocked, type DispatchView } from "./engine";
import { Db, Tx, pushChange, staffOf } from "./log";
import { LegKind, mayCarry } from "./rules";

// Loads the dispatch assistant sends out by itself. It decides what goes together;
// this file decides what it may see and touch.

const AGENT = "agent";
const MAX_LOAD = 30;
const MAX_GROUP = 20;
const GROUP_GAP_MS = 10 * 60 * 1000;
const QUEUE_LIMIT = 500;
const MAX_REASON = 500;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type Point = { lat: number; lng: number };
/** Where a load goes, vague on purpose: a point rounded to about a kilometre, or a shop as a hash. */
type Heading = { hubId: string; toHubId: string | null; legKind: LegKind; points: Point[]; shop: string | null };
export type AgentQueue = {
  parcels: (Heading & { orderId: string })[];
  waiting: (Heading & { dispatchId: string; count: number; createdAt: string })[];
  /** Accepted, still at the hub. */
  loading: (Heading & { driverId: string; driverCode: string | null; count: number })[];
};

type Shipment = typeof shipments.$inferSelect;
type Leg = typeof shipmentLegs.$inferSelect;

const nextSeq = sql`CASE WHEN ${shipments.status} = 'created' THEN 1 ELSE ${shipments.currentLegSeq} + 1 END`;

/** Parcels waiting for a carrier that no person has a say in: not taken back by the hub, not failed at the door. */
const sendable = (db: Db | Tx, orderIds?: string[]) =>
  db
    .select({ s: shipments, leg: shipmentLegs })
    .from(shipments)
    .innerJoin(shipmentLegs, and(eq(shipmentLegs.shipmentId, shipments.id), eq(shipmentLegs.seq, nextSeq)))
    .where(
      and(
        orderIds ? inArray(shipments.orderId, orderIds) : undefined,
        inArray(shipments.status, ["created", "at_hub"]),
        isNull(shipments.simSpeed),
        inArray(shipmentLegs.mode, ["road", "last_mile"]),
        eq(shipmentLegs.status, "pending"),
        isNull(shipmentLegs.carrierId),
        or(ne(shipmentLegs.mode, "last_mile"), eq(shipments.attempts, 0)),
        notExists(
          db
            .select({ one: sql`1` })
            .from(dispatchItems)
            .where(
              and(
                eq(dispatchItems.shipmentId, shipments.id),
                or(
                  eq(dispatchItems.active, true),
                  and(
                    eq(dispatchItems.legSeq, shipmentLegs.seq),
                    exists(
                      db
                        .select({ one: sql`1` })
                        .from(dispatchLog)
                        .where(and(eq(dispatchLog.dispatchId, dispatchItems.dispatchId), eq(dispatchLog.type, "dispatch_cancelled"))),
                    ),
                  ),
                ),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(shipments.createdAt), asc(shipments.id))
    .limit(QUEUE_LIMIT);

const vague = (n: number) => Math.round(n * 100) / 100;

const headingOf = (s: Shipment, leg: Leg, pin: (s: Shipment) => Point | null): Heading => {
  const legKind: LegKind = leg.fromHubId === null ? "pickup" : leg.mode === "last_mile" ? "last_mile" : "transfer";
  const at = legKind === "last_mile" ? pin(s) : null;
  return {
    hubId: (legKind === "pickup" ? leg.toHubId : leg.fromHubId)!,
    toHubId: leg.toHubId,
    legKind,
    points: at ? [{ lat: vague(at.lat), lng: vague(at.lng) }] : [],
    shop:
      legKind === "pickup" && s.sellerIds.length > 0
        ? createHash("sha256").update(s.sellerIds[0]).digest("hex").slice(0, 12)
        : null,
  };
};

/** One heading for parcels that travel together; a shop only when they all share it. */
const together = (all: Heading[]): Heading => ({
  ...all[0],
  points: all.flatMap((h) => h.points),
  shop: all.every((h) => h.shop === all[0].shop) ? all[0].shop : null,
});

const groupBy = <T>(items: T[], key: (t: T) => string): T[][] => {
  const out = new Map<string, T[]>();
  for (const i of items) out.set(key(i), [...(out.get(key(i)) ?? []), i]);
  return [...out.values()];
};

export const agentQueue = async (): Promise<AgentQueue> => {
  const db = getDb();
  const pin = await pinFinder();
  const ready = await sendable(db);
  const waiting = await db
    .select({ d: dispatches, s: shipments, leg: shipmentLegs })
    .from(dispatches)
    .innerJoin(dispatchItems, and(eq(dispatchItems.dispatchId, dispatches.id), eq(dispatchItems.active, true)))
    .innerJoin(shipments, eq(shipments.id, dispatchItems.shipmentId))
    .innerJoin(shipmentLegs, and(eq(shipmentLegs.shipmentId, shipments.id), eq(shipmentLegs.seq, dispatchItems.legSeq)))
    .where(eq(dispatches.status, "waiting"))
    .orderBy(asc(dispatches.createdAt), asc(dispatches.id));
  const loading = (await heldLegs(db)).filter(({ leg }) => leg.status === "pending");
  const carriers = [...new Set(loading.map((l) => l.leg.carrierId!))];
  const codes = new Map(
    carriers.length === 0
      ? []
      : (
          await db.select({ id: shippers.userId, code: shippers.code }).from(shippers).where(inArray(shippers.userId, carriers))
        ).map((r) => [r.id, r.code]),
  );
  return {
    parcels: ready.map(({ s, leg }) => ({ orderId: s.orderId, ...headingOf(s, leg, pin) })),
    waiting: groupBy(waiting, (w) => w.d.id).map((g) => ({
      dispatchId: g[0].d.id,
      count: g.length,
      createdAt: g[0].d.createdAt.toISOString(),
      ...together(g.map((w) => headingOf(w.s, w.leg, pin))),
    })),
    loading: groupBy(
      loading.map((l) => ({ driverId: l.leg.carrierId!, h: headingOf(l.shipment, l.leg, pin) })),
      (l) => [l.driverId, l.h.hubId, l.h.toHubId, l.h.legKind, l.h.shop].join("|"),
    ).map((g) => ({
      driverId: g[0].driverId,
      driverCode: codes.get(g[0].driverId) ?? null,
      count: g.length,
      ...together(g.map((l) => l.h)),
    })),
  };
};

const strings = (v: unknown, min: number, max: number): string[] => {
  if (!Array.isArray(v) || v.length < min || v.length > max) throw bad();
  const out = v.map((x) => shortText(x, 128));
  if (out.some((x) => x === undefined) || new Set(out).size !== out.length) throw bad();
  return out as string[];
};

/** Sends one load out for the assistant; the hub reads it in its history. */
export const agentSend = async (body: Record<string, unknown>): Promise<DispatchView> => {
  if (typeof body.hubId !== "string" || !UUID.test(body.hubId)) throw bad();
  const hubId = body.hubId;
  const orderIds = strings(body.orderIds, 1, MAX_LOAD);
  const preferred = shortText(body.preferredDriverId, 128);
  const why = shortText(body.detail, MAX_REASON) ?? null;
  return openDispatch({
    createdBy: AGENT,
    orderIds,
    preferred,
    hubOf: async () => hubId,
    // Asked again under the parcels' locks: the hub may have taken one back since the assistant looked.
    check: async (tx) => {
      if ((await sendable(tx, orderIds)).length !== orderIds.length) {
        throw new ScanError(409, "Có kiện không còn để trợ lý tự giao"); // i18n-ignore: only the assistant reads it
      }
    },
    then: (tx, d, view) =>
      insertNote(tx, {
        hubId,
        dispatchId: d.id,
        driverId: null,
        kind: "auto_sent",
        data: { count: view.orderIds.length },
        detail: why,
      }),
  });
};

/** Puts loads nobody took into the oldest of them and asks everyone again. */
export const agentGroup = async (body: Record<string, unknown>): Promise<DispatchView> => {
  const ids = strings(body.dispatchIds, 2, MAX_GROUP);
  if (ids.some((id) => !UUID.test(id))) throw bad();
  const why = shortText(body.detail, MAX_REASON) ?? null;
  return getDb().transaction(async (tx) => {
    const found = await tx.select().from(dispatches).where(inArray(dispatches.id, ids)).orderBy(asc(dispatches.id)).for("update");
    const [target, ...rest] = [...found].sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1),
    );
    const alike = (d: typeof target) =>
      d.status === "waiting" && d.hubId === target.hubId && d.toHubId === target.toHubId && d.legKind === target.legKind;
    if (found.length !== ids.length || !found.every(alike)) {
      throw new ScanError(409, "Các lượt này không gom được với nhau"); // i18n-ignore: only the assistant reads it
    }
    if (await lastNoteAt(tx, target.id, "grouped", GROUP_GAP_MS)) {
      throw new ScanError(429, "Lượt này vừa được gom"); // i18n-ignore: only the assistant reads it
    }
    await tx
      .update(dispatchItems)
      .set({ dispatchId: target.id })
      .where(and(inArray(dispatchItems.dispatchId, rest.map((d) => d.id)), eq(dispatchItems.active, true)));
    const size = await activeCount(tx, target.id);
    if (size > MAX_LOAD) throw new ScanError(409, "Nhóm quá lớn"); // i18n-ignore: only the assistant reads it
    // Grouping must not turn loads someone could still carry into one nobody can.
    const fits = (await loadCandidates(tx, target)).some(
      (c) => c.onDuty && mayCarry(target.legKind, c) && c.capacity - c.held >= size,
    );
    if (!fits) throw new ScanError(409, "Chưa ai đủ chỗ cho cả nhóm"); // i18n-ignore: only the assistant reads it
    await tx
      .update(dispatches)
      .set({ status: "cancelled", closedAt: now() })
      .where(inArray(dispatches.id, rest.map((d) => d.id)));
    const staff = await staffOf(tx, [target.hubId]);
    for (const d of rest) await pushChange(tx, "agent_note", d.id, staff, d.id);
    const view = await retryLocked(tx, target);
    await insertNote(tx, {
      hubId: target.hubId,
      dispatchId: target.id,
      driverId: null,
      kind: "grouped",
      data: { count: size },
      detail: why,
    });
    return view;
  });
};
