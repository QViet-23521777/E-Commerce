import { randomUUID } from "crypto";
import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import {
  ScanType,
  SCAN_TYPES,
  hubLinks,
  hubStaff,
  hubs,
  outbox,
  shipmentLegs,
  shipments,
  trackingEvents,
} from "../db/schema";
import { Edge } from "../routing/dijkstra";
import { HubRef, matchHub } from "../routing/match";
import { PlannedLeg, computeEta, planRoute } from "../routing/plan";
import { sellerAddress } from "../lookup/seller";

export type OrderProcessing = {
  eventId: string;
  type: "order.processing";
  orderId: string;
  buyerId: string;
  sellerIds: string[];
  shipping: { fullName: string; phone: string; line1: string; city: string };
  occurredAt: string;
};

export type TrackingEventMessage = {
  eventId: string;
  type: "tracking.event";
  orderId: string;
  buyerId: string;
  sellerIds: string[];
  scan: ScanType;
  hubName: string | null;
  shipmentStatus: string;
  eta: string | null;
  occurredAt: string;
};

export type TrackingView = {
  orderId: string;
  status: string;
  eta: string | null;
  currentLegSeq: number;
  legs: {
    seq: number;
    from: string;
    to: string;
    mode: string;
    status: string;
    departedAt: string | null;
    arrivedAt: string | null;
  }[];
  events: { type: string; hubName: string | null; occurredAt: string; note: string | null }[];
};

export class ScanError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export const isScanType = (v: unknown): v is ScanType =>
  typeof v === "string" && (SCAN_TYPES as readonly string[]).includes(v);

let nowFn: (() => Date) | null = null;
// Test hook: freeze the clock.
export const setNow = (fn: (() => Date) | null) => {
  nowFn = fn;
};
const now = () => (nowFn ? nowFn() : new Date());

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type LegRow = typeof shipmentLegs.$inferSelect;
type ShipmentRow = typeof shipments.$inferSelect;

const SELLER = "Người bán";
const RECIPIENT = "Người nhận";

const toHubRef = (h: typeof hubs.$inferSelect): HubRef => ({
  id: h.id,
  code: h.code,
  type: h.type as HubRef["type"],
  country: h.country,
  provinceKeys: h.provinceKeys,
  handlingMin: h.handlingMin,
});

const loadHubs = async (db: Db | Tx) => (await db.select().from(hubs)).map((h) => ({ row: h, ref: toHubRef(h) }));

const asPlanned = (legs: LegRow[]): PlannedLeg[] =>
  legs.map((l) => ({
    seq: l.seq,
    fromHubId: l.fromHubId,
    toHubId: l.toHubId,
    mode: l.mode as PlannedLeg["mode"],
    plannedMin: l.plannedMin,
  }));

export const createShipmentForOrder = async (e: OrderProcessing): Promise<{ created: boolean }> => {
  const db = getDb();
  const address = e.sellerIds.length > 0 ? await sellerAddress(e.sellerIds[0]) : "";
  const all = await loadHubs(db);
  const refs = all.map((h) => h.ref);
  const pickup = matchHub([address], refs);
  const delivery = matchHub([e.shipping.city, e.shipping.line1], refs, "HCM-Q7", { vnOnly: true });
  const links = await db.select().from(hubLinks);
  const edges: Edge[] = links.map((l) => ({
    from: l.fromHubId,
    to: l.toHubId,
    mode: l.mode as Edge["mode"],
    durationMin: l.durationMin,
  }));
  const legs = planRoute(pickup, delivery, edges);
  const at = now();
  const eta = computeEta(at, legs, 1, new Map(refs.map((h) => [h.id, h])));
  const pickupRow = all.find((h) => h.ref.id === pickup.id)!.row;
  const deliveryRow = all.find((h) => h.ref.id === delivery.id)!.row;

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(shipments)
      .values({
        orderId: e.orderId,
        buyerId: e.buyerId,
        sellerIds: e.sellerIds,
        originLat: pickupRow.lat,
        originLng: pickupRow.lng,
        destLat: deliveryRow.lat,
        destLng: deliveryRow.lng,
        destAddress: [e.shipping.line1, e.shipping.city].filter(Boolean).join(", "),
        status: "created",
        currentLegSeq: 1,
        eta,
      })
      .onConflictDoNothing({ target: shipments.orderId })
      .returning({ id: shipments.id });
    if (inserted.length === 0) return { created: false };
    await tx.insert(shipmentLegs).values(
      legs.map((l) => ({
        shipmentId: inserted[0].id,
        seq: l.seq,
        fromHubId: l.fromHubId,
        toHubId: l.toHubId,
        mode: l.mode,
        plannedMin: l.plannedMin,
      })),
    );
    return { created: true };
  });
};

export const cancelShipmentForOrder = async (orderId: string): Promise<"cancelled" | "too_late"> =>
  getDb().transaction(async (tx) => {
    // Placeholder first so a concurrent create sees the row; DO NOTHING keeps an existing one.
    await tx
      .insert(shipments)
      .values({ orderId, status: "cancelled" })
      .onConflictDoNothing({ target: shipments.orderId });
    const [s] = await tx.select().from(shipments).where(eq(shipments.orderId, orderId)).for("update");
    if (s.status === "cancelled") return "cancelled";
    if (s.status !== "created") return "too_late";
    await tx.update(shipments).set({ status: "cancelled" }).where(eq(shipments.id, s.id));
    return "cancelled";
  });

// Scan types this staff hub may record right now.
const allowedActions = (s: ShipmentRow, legs: LegRow[], hubId: string): ScanType[] => {
  const cur = legs.find((l) => l.seq === s.currentLegSeq);
  const next = legs.find((l) => l.seq === s.currentLegSeq + 1);
  switch (s.status) {
    case "created": {
      const first = legs.find((l) => l.seq === 1);
      return first?.toHubId === hubId ? ["picked_up"] : [];
    }
    case "picked_up":
    case "in_transit":
      return cur && cur.status === "in_transit" && cur.mode !== "last_mile" && cur.toHubId === hubId
        ? ["arrived_hub"]
        : [];
    case "at_hub":
      if (!next || next.fromHubId !== hubId) return [];
      return [next.mode === "last_mile" ? "out_for_delivery" : "departed_hub"];
    case "out_for_delivery":
      return cur && cur.fromHubId === hubId ? ["delivered", "failed_attempt"] : [];
    default:
      return [];
  }
};

export const scan = async (input: {
  orderId: string;
  type: ScanType;
  actorId: string;
  note?: string;
}): Promise<TrackingView> => {
  const db = getDb();
  const [staff] = await db
    .select({ hubId: hubStaff.hubId })
    .from(hubStaff)
    .where(eq(hubStaff.userId, input.actorId));
  if (!staff) throw new ScanError(403, "Bạn không phải nhân viên của kho nào");

  await db.transaction(async (tx) => {
    const [s] = await tx
      .select()
      .from(shipments)
      .where(eq(shipments.orderId, input.orderId))
      .for("update");
    if (!s) throw new ScanError(404, "Không tìm thấy đơn hàng");
    const legs = await tx
      .select()
      .from(shipmentLegs)
      .where(eq(shipmentLegs.shipmentId, s.id))
      .orderBy(asc(shipmentLegs.seq));

    if (s.status === "cancelled") throw new ScanError(409, "Đơn hàng đã bị huỷ");
    if (!allowedActions(s, legs, staff.hubId).includes(input.type)) {
      throw new ScanError(409, "Thao tác quét không hợp lệ với trạng thái hiện tại của đơn hàng");
    }

    const at = now();
    const seq = s.currentLegSeq;
    const legAt = (n: number) => legs.find((l) => l.seq === n)!;
    const setLeg = (n: number, v: Partial<typeof shipmentLegs.$inferInsert>) =>
      tx.update(shipmentLegs).set(v).where(and(eq(shipmentLegs.shipmentId, s.id), eq(shipmentLegs.seq, n)));

    let status: string = s.status;
    let newSeq = seq;
    let attempts = s.attempts;
    switch (input.type) {
      case "picked_up":
        await setLeg(1, { status: "in_transit", departedAt: at });
        status = "picked_up";
        break;
      case "arrived_hub":
        await setLeg(seq, { status: "done", arrivedAt: at });
        status = "at_hub";
        break;
      case "departed_hub":
      case "out_for_delivery":
        newSeq = seq + 1;
        await setLeg(newSeq, { status: "in_transit", departedAt: at });
        status = input.type === "departed_hub" ? "in_transit" : "out_for_delivery";
        break;
      case "delivered":
        await setLeg(seq, { status: "done", arrivedAt: at });
        status = "delivered";
        break;
      case "failed_attempt":
        await setLeg(seq, { status: "pending", departedAt: null });
        newSeq = seq - 1;
        attempts += 1;
        status = "at_hub";
        break;
    }

    const hubMap = new Map((await loadHubs(tx)).map((h) => [h.ref.id, h]));
    const refs = new Map([...hubMap].map(([id, h]) => [id, h.ref]));
    let eta: Date;
    if (status === "delivered") {
      eta = at;
    } else if (status === "at_hub") {
      const here = legAt(newSeq).toHubId;
      const handling = here ? (refs.get(here)?.handlingMin ?? 0) : 0;
      eta = computeEta(new Date(at.getTime() + handling * 60_000), asPlanned(legs), newSeq + 1, refs);
    } else {
      eta = computeEta(at, asPlanned(legs), newSeq, refs);
    }

    await tx
      .update(shipments)
      .set({ status, currentLegSeq: newSeq, attempts, eta, shipperId: input.type === "picked_up" ? input.actorId : s.shipperId })
      .where(eq(shipments.id, s.id));

    const eventId = randomUUID();
    await tx.insert(trackingEvents).values({
      eventId,
      shipmentId: s.id,
      legSeq: seq,
      type: input.type,
      hubId: staff.hubId,
      actorId: input.actorId,
      actorRole: "hub_staff",
      note: input.note ?? null,
      occurredAt: at,
    });
    const message: TrackingEventMessage = {
      eventId,
      type: "tracking.event",
      orderId: s.orderId,
      buyerId: s.buyerId,
      sellerIds: s.sellerIds,
      scan: input.type,
      hubName: hubMap.get(staff.hubId)?.row.name ?? null,
      shipmentStatus: status,
      eta: eta.toISOString(),
      occurredAt: at.toISOString(),
    };
    await tx.insert(outbox).values({ topic: "tracking-events", key: s.orderId, payload: message });
  });

  const view = await buildView(input.orderId);
  return view!;
};

const buildView = async (orderId: string): Promise<TrackingView | null> => {
  const db = getDb();
  const [s] = await db.select().from(shipments).where(eq(shipments.orderId, orderId));
  if (!s) return null;
  const names = new Map((await db.select({ id: hubs.id, name: hubs.name }).from(hubs)).map((h) => [h.id, h.name]));
  const legs = await db
    .select()
    .from(shipmentLegs)
    .where(eq(shipmentLegs.shipmentId, s.id))
    .orderBy(asc(shipmentLegs.seq));
  const events = await db
    .select()
    .from(trackingEvents)
    .where(eq(trackingEvents.shipmentId, s.id))
    .orderBy(asc(trackingEvents.occurredAt), asc(trackingEvents.id));
  return {
    orderId: s.orderId,
    status: s.status,
    eta: s.eta ? s.eta.toISOString() : null,
    currentLegSeq: s.currentLegSeq,
    legs: legs.map((l) => ({
      seq: l.seq,
      from: l.fromHubId ? (names.get(l.fromHubId) ?? "") : SELLER,
      to: l.toHubId ? (names.get(l.toHubId) ?? "") : RECIPIENT,
      mode: l.mode,
      status: l.status,
      departedAt: l.departedAt ? l.departedAt.toISOString() : null,
      arrivedAt: l.arrivedAt ? l.arrivedAt.toISOString() : null,
    })),
    events: events.map((ev) => ({
      type: ev.type,
      hubName: ev.hubId ? (names.get(ev.hubId) ?? null) : null,
      occurredAt: ev.occurredAt.toISOString(),
      note: ev.note,
    })),
  };
};

export const getTrackingForUser = async (orderId: string, userId: string): Promise<TrackingView | null> => {
  const db = getDb();
  const [s] = await db.select().from(shipments).where(eq(shipments.orderId, orderId));
  if (!s) return null;
  if (s.buyerId !== userId && !s.sellerIds.includes(userId)) {
    const [staff] = await db.select().from(hubStaff).where(eq(hubStaff.userId, userId));
    if (!staff) return null;
  }
  return buildView(orderId);
};

export const listHubShipments = async (
  userId: string,
): Promise<{
  hub: { code: string; name: string };
  shipments: { orderId: string; status: string; nextActions: ScanType[] }[];
} | null> => {
  const db = getDb();
  const [row] = await db
    .select({ hubId: hubStaff.hubId, code: hubs.code, name: hubs.name })
    .from(hubStaff)
    .innerJoin(hubs, eq(hubs.id, hubStaff.hubId))
    .where(eq(hubStaff.userId, userId));
  if (!row) return null;

  const open = await db
    .select()
    .from(shipments)
    .where(notInArray(shipments.status, ["delivered", "cancelled"]))
    .orderBy(asc(shipments.createdAt), asc(shipments.id));
  const legs = open.length
    ? await db.select().from(shipmentLegs).where(inArray(shipmentLegs.shipmentId, open.map((s) => s.id)))
    : [];

  const out: { orderId: string; status: string; nextActions: ScanType[] }[] = [];
  for (const s of open) {
    const mine = legs.filter((l) => l.shipmentId === s.id);
    const touches = mine.some(
      (l) =>
        (l.seq === s.currentLegSeq || l.seq === s.currentLegSeq + 1) &&
        (l.fromHubId === row.hubId || l.toHubId === row.hubId),
    );
    if (touches) out.push({ orderId: s.orderId, status: s.status, nextActions: allowedActions(s, mine, row.hubId) });
  }
  return { hub: { code: row.code, name: row.name }, shipments: out };
};

export const assignHubStaff = async (userId: string, hubCode: string): Promise<void> => {
  const db = getDb();
  const [hub] = await db.select({ id: hubs.id }).from(hubs).where(eq(hubs.code, hubCode));
  if (!hub) throw new ScanError(404, "Không tìm thấy kho");
  await db
    .insert(hubStaff)
    .values({ userId, hubId: hub.id })
    .onConflictDoUpdate({ target: hubStaff.userId, set: { hubId: hub.id } });
};

export const removeHubStaff = async (userId: string): Promise<void> => {
  await getDb().delete(hubStaff).where(eq(hubStaff.userId, userId));
};

export const listHubs = async () => {
  const db = getDb();
  const all = await db.select().from(hubs).orderBy(asc(hubs.code));
  const staff = await db.select().from(hubStaff);
  return all.map((h) => ({
    code: h.code,
    name: h.name,
    type: h.type,
    province: h.province,
    staff: staff.filter((s) => s.hubId === h.id).map((s) => s.userId),
  }));
};
