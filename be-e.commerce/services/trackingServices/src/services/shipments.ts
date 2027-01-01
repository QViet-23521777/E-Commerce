import { randomUUID } from "crypto";
import { and, asc, eq, inArray, isNotNull, notInArray } from "drizzle-orm";
import { dispatchConfig } from "../dispatch/config";
import { cleanTransport, releaseShipment } from "../dispatch/custody";
import { DispatchView, dispatchViews } from "../dispatch/engine";
import { LogType, addLog } from "../dispatch/log";
import { getDb } from "../db/client";
import {
  dispatchItems,
  dispatches,
  ScanType,
  SCAN_TYPES,
  hubLinks,
  hubStaff,
  hubs,
  outbox,
  shipmentLegs,
  shipments,
  shippers,
  trackingEvents,
} from "../db/schema";
import { LatLng, routePolyline } from "../geo/osrm";
import { LegShape, legShape } from "../geo/shape";
import { Edge } from "../routing/dijkstra";
import { HubRef, matchHub } from "../routing/match";
import { userProfile } from "../lookup/users";
import { daysLate, promiseDays, promisedBy } from "../routing/promise";
import { MAX_FAILS, openSlots, slotPending, slotView } from "../routing/slots";
import { PlannedLeg, computeEta, planRoute } from "../routing/plan";
import { sellerAddress } from "../lookup/seller";
import { getGpsStore } from "../gps/store";

export type OrderProcessing = {
  eventId: string;
  type: "order.processing";
  orderId: string;
  buyerId: string;
  sellerIds: string[];
  shipping: {
    fullName: string;
    phone: string;
    line1: string;
    city: string;
    lat?: number | null;
    lng?: number | null;
  };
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
  /** The day told to the buyer at the start; null for orders without a route. */
  promisedAt: string | null;
  /** Days past it while still not delivered; 0 when on time. */
  daysLate: number;
  currentLegSeq: number;
  speed: number;
  lastLocation: { lat: number; lng: number; at: string } | null;
  /** The shipper is on the way to this very order; told to the buyer and sellers only. */
  heading: boolean;
  /** What happens after a failed delivery; null when there was none, or it is out again. */
  redelivery: {
    /** choose with a time: that one is over. searching: over, and still looking for someone. contact: the hub decides with the buyer. */
    state: "choose" | "booked" | "searching" | "accepted" | "contact";
    from: string | null;
    to: string | null;
    by: "buyer" | "system" | null;
    /** Times the buyer may choose now; empty for anyone else. */
    slots: { from: string; to: string }[];
  } | null;
  legs: {
    seq: number;
    from: string;
    to: string;
    mode: string;
    status: string;
    plannedMin: number;
    departedAt: string | null;
    arrivedAt: string | null;
    fromPoint: LatLng | null;
    toPoint: LatLng | null;
    shape: LegShape;
    polyline: string | null;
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
export const now = () => (nowFn ? nowFn() : new Date());

let onDeliveredFn: ((orderId: string) => unknown) | null = null;
/** Runs after a delivered scan commits; index.ts clears the shipper's last GPS point here. */
export const setOnDelivered = (fn: ((orderId: string) => unknown) | null) => {
  onDeliveredFn = fn;
};

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type LegRow = typeof shipmentLegs.$inferSelect;
type ShipmentRow = typeof shipments.$inferSelect;

const SELLER = "Người bán"; // i18n-ignore: data, the FE translates it
const RECIPIENT = "Người nhận"; // i18n-ignore: data, the FE translates it

const toHubRef = (h: typeof hubs.$inferSelect): HubRef => ({
  id: h.id,
  code: h.code,
  type: h.type as HubRef["type"],
  country: h.country,
  provinceKeys: h.provinceKeys,
  handlingMin: h.handlingMin,
  lat: h.lat,
  lng: h.lng,
});

const loadHubs = async (db: Db | Tx) => (await db.select().from(hubs)).map((h) => ({ row: h, ref: toHubRef(h) }));

const linkKey = (from: string, to: string) => `${from}>${to}`;

const inRange = (v: unknown, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max;

/** The buyer's map pin, when the order carries a usable one. */
const pinOf = (shipping: OrderProcessing["shipping"]): LatLng | null =>
  inRange(shipping.lat, 90) && inRange(shipping.lng, 180) ? { lat: shipping.lat, lng: shipping.lng } : null;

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
  const delivery = matchHub([e.shipping.city, e.shipping.line1], refs, "HCM-Q7", {
    vnOnly: true,
    near: pinOf(e.shipping) ?? undefined,
  });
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
  const linkKm = new Map(links.map((l) => [linkKey(l.fromHubId, l.toHubId), l.distanceKm]));
  const routeKm = legs.reduce((km, l) => km + (l.fromHubId && l.toHubId ? (linkKm.get(linkKey(l.fromHubId, l.toHubId)) ?? 0) : 0), 0);
  const promisedAt = promisedBy(at, promiseDays(pickupRow, deliveryRow, routeKm));
  const pin = pinOf(e.shipping);
  const dest = pin ?? { lat: deliveryRow.lat, lng: deliveryRow.lng };
  const linkLines = new Map(links.map((l) => [linkKey(l.fromHubId, l.toHubId), l.polyline]));
  // OSRM runs before the transaction so no row lock is held over HTTP.
  const lastMileLine =
    pin && deliveryRow.country === "VN" ? ((await routePolyline(deliveryRow, pin))?.polyline ?? null) : null;
  const legLine = (l: PlannedLeg): string | null => {
    if (l.mode === "last_mile") return lastMileLine;
    if (!l.fromHubId || !l.toHubId) return null;
    return linkLines.get(linkKey(l.fromHubId, l.toHubId)) ?? null;
  };

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(shipments)
      .values({
        orderId: e.orderId,
        buyerId: e.buyerId,
        sellerIds: e.sellerIds,
        originLat: pickupRow.lat,
        originLng: pickupRow.lng,
        destLat: dest.lat,
        destLng: dest.lng,
        destAddress: [e.shipping.line1, e.shipping.city].filter(Boolean).join(", "),
        recipientName: e.shipping.fullName || null,
        status: "created",
        currentLegSeq: 1,
        eta,
        promisedAt,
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
        polyline: legLine(l),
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
    await releaseShipment(tx, s.id);
    return "cancelled";
  });

// The hub where the next scan must happen, or null when no scan is possible.
const expectedHub = (s: ShipmentRow, legs: LegRow[]): string | null => {
  const cur = legs.find((l) => l.seq === s.currentLegSeq);
  const next = legs.find((l) => l.seq === s.currentLegSeq + 1);
  switch (s.status) {
    case "created":
      return legs.find((l) => l.seq === 1)?.toHubId ?? null;
    case "picked_up":
    case "in_transit":
      return cur && cur.status === "in_transit" && cur.mode !== "last_mile" ? cur.toHubId : null;
    case "in_customs":
      return cur?.toHubId ?? null;
    case "at_hub":
      return next?.fromHubId ?? null;
    case "out_for_delivery":
      return cur?.fromHubId ?? null;
    default:
      return null;
  }
};

// Scan types this hub may record right now. Once a shipper has the parcel,
// only that shipper (or the simulator) closes the last mile, not hub staff.
const allowedActions = (
  s: ShipmentRow,
  legs: LegRow[],
  hubId: string | null,
  role: ScanActor["role"],
): ScanType[] => {
  const hub = expectedHub(s, legs);
  if (!hub || hub !== hubId) return [];
  switch (s.status) {
    case "created":
      return ["picked_up"];
    case "picked_up":
    case "in_transit":
      return ["arrived_hub"];
    case "in_customs":
      return ["customs_cleared"];
    case "at_hub": {
      const next = legs.find((l) => l.seq === s.currentLegSeq + 1)!;
      return [next.mode === "last_mile" ? "out_for_delivery" : "departed_hub"];
    }
    case "out_for_delivery":
      return role === "hub_staff" && s.shipperId ? [] : ["delivered", "failed_attempt"];
    default:
      return [];
  }
};

export type ScanActor = { id: string; role: "hub_staff" | "shipper" | "system"; hubId: string | null };

export const scan = async (input: {
  orderId: string;
  type: ScanType;
  actorId: string;
  note?: string;
  shipperId?: string;
  transport?: { company?: string; ref?: string };
  quiet?: boolean;
}): Promise<TrackingView> => {
  const [staff] = await getDb()
    .select({ hubId: hubStaff.hubId })
    .from(hubStaff)
    .where(eq(hubStaff.userId, input.actorId));
  if (!staff) throw new ScanError(403, "Bạn không phải nhân viên của kho nào");
  return applyScan({
    orderId: input.orderId,
    type: input.type,
    actor: { id: input.actorId, role: "hub_staff", hubId: staff.hubId },
    note: input.note,
    shipperId: input.shipperId,
    transport: input.transport,
    quiet: input.quiet,
  });
};

export const LOG_FOR_SCAN: Partial<Record<ScanType, LogType>> = {
  picked_up: "handed_over",
  departed_hub: "handed_over",
  out_for_delivery: "handed_over",
  arrived_hub: "arrived",
  delivered: "delivered",
  failed_attempt: "failed",
};

/** Locks the shipment and applies one scan. A `system` actor scans at the hub the next action expects. */
export const applyScan = async (input: {
  orderId: string;
  type: ScanType;
  actor: ScanActor;
  note?: string;
  shipperId?: string;
  /** Who should be carrying the leg this scan starts; refused when that changed meanwhile. */
  carrierId?: string;
  /** Airline or shipping line and its number, for a departure by air or sea. */
  transport?: { company?: string; ref?: string };
  /** The caller records one log line for many parcels. */
  quiet?: boolean;
}): Promise<TrackingView> => {
  const db = getDb();
  const delivered = await db.transaction(async (tx) => {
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
    const hubId = input.actor.role === "system" ? expectedHub(s, legs) : input.actor.hubId;
    if (
      input.actor.role === "hub_staff" &&
      s.status === "out_for_delivery" &&
      s.shipperId &&
      (input.type === "delivered" || input.type === "failed_attempt")
    ) {
      throw new ScanError(409, "Đơn đang do shipper giao, chỉ shipper xác nhận được");
    }
    if (!hubId || !allowedActions(s, legs, hubId, input.actor.role).includes(input.type)) {
      throw new ScanError(409, "Thao tác quét không hợp lệ với trạng thái hiện tại của đơn hàng");
    }

    // The leg this scan starts or ends.
    const departing = input.type === "picked_up" || input.type === "departed_hub" || input.type === "out_for_delivery";
    const leg = legs.find((l) => l.seq === (departing && input.type !== "picked_up" ? s.currentLegSeq + 1 : s.currentLegSeq))!;
    const byAirOrSea = leg.mode === "air" || leg.mode === "sea";
    if (departing && input.carrierId !== undefined && leg.carrierId !== input.carrierId) {
      throw new ScanError(409, "Người chở kiện này vừa thay đổi");
    }
    if (departing && input.actor.role !== "system") {
      if (input.actor.role === "shipper" && leg.carrierId !== input.actor.id) throw new ScanError(403, "Bạn không chở kiện này");
      if (input.type === "out_for_delivery") {
        if (!leg.carrierId) throw new ScanError(400, "Hãy giao đơn cho shipper trước");
        if (input.shipperId !== undefined && input.shipperId !== leg.carrierId) {
          throw new ScanError(409, "Shipper khác đã nhận đơn này");
        }
      } else if (!leg.carrierId && !byAirOrSea && dispatchConfig().requireCarrier) {
        throw new ScanError(409, "Chưa có người nhận chở kiện này");
      }
    }
    let shipperId = s.shipperId;
    if (input.type === "out_for_delivery") shipperId = leg.carrierId;
    if (input.type === "failed_attempt") shipperId = null;
    // Leaving without a carrier ends any search for one; finishing the leg ends the job.
    if (input.type !== "customs_cleared" && (!departing || !leg.carrierId)) {
      await tx
        .update(dispatchItems)
        .set({ active: false })
        .where(and(eq(dispatchItems.shipmentId, s.id), eq(dispatchItems.active, true)));
    }

    // Whatever the hub later does with that load is no longer about this parcel.
    if (input.type === "failed_attempt") await tx.delete(dispatchItems).where(eq(dispatchItems.shipmentId, s.id));

    const hubMap = new Map((await loadHubs(tx)).map((h) => [h.ref.id, h]));
    const refs = new Map([...hubMap].map(([id, h]) => [id, h.ref]));
    const at = now();
    const seq = s.currentLegSeq;
    const legAt = (n: number) => legs.find((l) => l.seq === n)!;
    const setLeg = (n: number, v: Partial<typeof shipmentLegs.$inferInsert>) =>
      tx.update(shipmentLegs).set(v).where(and(eq(shipmentLegs.shipmentId, s.id), eq(shipmentLegs.seq, n)));

    // Kept when the driver already reported arriving.
    const carrierDone = leg.carrierId ? (leg.carrierDoneAt ?? at) : null;
    let status: string = s.status;
    let newSeq = seq;
    let attempts = s.attempts;
    switch (input.type) {
      case "picked_up":
        await setLeg(1, { status: "in_transit", departedAt: at });
        status = "picked_up";
        break;
      case "arrived_hub":
        await setLeg(seq, { status: "done", arrivedAt: at, carrierDoneAt: carrierDone });
        status = refs.get(hubId)?.type === "customs" ? "in_customs" : "at_hub";
        break;
      case "customs_cleared":
        status = "at_hub";
        break;
      case "departed_hub":
      case "out_for_delivery":
        newSeq = seq + 1;
        await setLeg(newSeq, {
          status: "in_transit",
          departedAt: at,
          ...(byAirOrSea && input.transport ? cleanTransport(input.transport) : {}),
        });
        status = input.type === "departed_hub" ? "in_transit" : "out_for_delivery";
        break;
      case "delivered":
        await setLeg(seq, { status: "done", arrivedAt: at, carrierDoneAt: carrierDone });
        status = "delivered";
        break;
      case "failed_attempt":
        await setLeg(seq, { status: "pending", departedAt: null, carrierId: null, carrierDoneAt: null });
        newSeq = seq - 1;
        attempts += 1;
        status = "at_hub";
        break;
    }

    let eta: Date;
    if (status === "delivered") {
      eta = at;
    } else if (status === "at_hub" || status === "in_customs") {
      // Waiting at the hub that ends leg newSeq: its handling time, then the legs after it.
      const here = legAt(newSeq).toHubId;
      const handling = here ? (refs.get(here)?.handlingMin ?? 0) : 0;
      eta = computeEta(new Date(at.getTime() + handling * 60_000), asPlanned(legs), newSeq + 1, refs);
    } else {
      eta = computeEta(at, asPlanned(legs), newSeq, refs);
    }

    await tx
      .update(shipments)
      .set({
        status,
        currentLegSeq: newSeq,
        attempts,
        eta,
        shipperId,
        // An appointment ends with the visit it was made for.
        ...(input.type === "failed_attempt" || input.type === "delivered"
          ? { redeliverFrom: null, redeliverTo: null, redeliverBy: null }
          : {}),
      })
      .where(eq(shipments.id, s.id));

    const eventId = randomUUID();
    await tx.insert(trackingEvents).values({
      eventId,
      shipmentId: s.id,
      legSeq: seq,
      type: input.type,
      hubId,
      actorId: input.actor.id,
      actorRole: input.actor.role,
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
      hubName: hubMap.get(hubId)?.row.name ?? null,
      shipmentStatus: status,
      eta: eta.toISOString(),
      occurredAt: at.toISOString(),
    };
    await tx.insert(outbox).values({ topic: "tracking-events", key: s.orderId, payload: message });
    const logType = LOG_FOR_SCAN[input.type];
    if (logType && !input.quiet) {
      await addLog(tx, {
        type: logType,
        hubId,
        driverId: leg.carrierId,
        notifyHubIds: [leg.fromHubId, leg.toHubId],
        data: { orderId: s.orderId },
      });
    }
    return status === "delivered";
  });

  if (delivered && onDeliveredFn) {
    try {
      await onDeliveredFn(input.orderId);
    } catch (err) {
      console.error(`[tracking] onDelivered failed for order ${input.orderId}:`, (err as Error).message);
    }
  }
  const view = await buildView(input.orderId, input.actor.role === "hub_staff" ? { staffHubId: input.actor.hubId ?? "" } : "party");
  return view!;
};

// "party" is the buyer or a seller; staff are other hub staff, who see the exact buyer spot only at the last-mile hub.
type Viewer = "party" | { staffHubId: string };

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Staff whose hub is not the last-mile leg's from-hub get a coarse location and address. */
const seesCoarseBuyerSpot = (viewer: Viewer, legs: { mode: string; fromHubId: string | null }[]): boolean => {
  if (viewer === "party") return false;
  const lastMile = legs.find((l) => l.mode === "last_mile");
  return lastMile?.fromHubId !== viewer.staffHubId;
};

/** The city/province: the trimmed last comma-separated part; "" when there is no comma or that part is empty, so no street leaks. */
export const coarseAddress = (address: string | null): string | null => {
  if (address === null) return null;
  const parts = address.split(",");
  return parts.length > 1 ? parts[parts.length - 1].trim() : "";
};

/** Whether the parcel is the one its shipper is heading for now. */
export const isCurrentStop = async (s: Pick<ShipmentRow, "id" | "status" | "shipperId">): Promise<boolean> => {
  if (s.status !== "out_for_delivery" || !s.shipperId) return false;
  const [d] = await getDb().select({ current: shippers.currentShipmentId }).from(shippers).where(eq(shippers.userId, s.shipperId));
  return d?.current === s.id;
};

// The shipper's live point, for the buyer and sellers only, while they are heading for this parcel.
const lastLocationOf = async (s: ShipmentRow): Promise<TrackingView["lastLocation"]> => {
  try {
    const p = await getGpsStore().getLast(s.orderId);
    return p ? { lat: p.lat, lng: p.lng, at: p.at } : null;
  } catch (err) {
    console.error(`[tracking] gps last point unavailable for order ${s.orderId}:`, (err as Error).message);
    return null;
  }
};

// A staff viewer is hub staff who are neither buyer nor seller; they never see lastLocation.
/** The last leg of a parcel that came back from the buyer and rests at the hub; undefined otherwise. */
export const legAfterFail = <L extends { seq: number; mode: string }>(
  s: Pick<ShipmentRow, "status" | "attempts" | "currentLegSeq" | "simSpeed">,
  legs: L[],
): L | undefined =>
  s.status === "at_hub" && s.attempts > 0 && s.simSpeed === null
    ? legs.find((l) => l.seq === s.currentLegSeq + 1 && l.mode === "last_mile")
    : undefined;

const redeliveryOf = async (s: ShipmentRow, legs: LegRow[], isBuyer: boolean): Promise<TrackingView["redelivery"]> => {
  const leg = legAfterFail(s, legs);
  if (!leg) return null;
  const slot = slotView(s);
  const [search] = await getDb()
    .select({ id: dispatchItems.id })
    .from(dispatchItems)
    .where(and(eq(dispatchItems.shipmentId, s.id), eq(dispatchItems.active, true)));
  const state = leg.carrierId
    ? "accepted"
    : s.attempts >= MAX_FAILS
      ? "contact"
      : !slot
        ? "choose"
        : slotPending(s, now())
          ? "booked"
          : search
            ? "searching"
            : "choose";
  return {
    state,
    from: slot?.from ?? null,
    to: slot?.to ?? null,
    by: s.redeliverBy as "buyer" | "system" | null,
    slots:
      isBuyer && state !== "accepted" && state !== "contact"
        ? openSlots(now()).map((o) => ({ from: o.from.toISOString(), to: o.to.toISOString() }))
        : [],
  };
};

const buildView = async (orderId: string, viewer: Viewer, isBuyer = false): Promise<TrackingView | null> => {
  const db = getDb();
  const [s] = await db.select().from(shipments).where(eq(shipments.orderId, orderId));
  if (!s) return null;
  const hubRows = new Map((await db.select().from(hubs)).map((h) => [h.id, h]));
  const point = (id: string | null): LatLng | null => {
    const h = id ? hubRows.get(id) : undefined;
    return h ? { lat: h.lat, lng: h.lng } : null;
  };
  const legs = await db
    .select()
    .from(shipmentLegs)
    .where(eq(shipmentLegs.shipmentId, s.id))
    .orderBy(asc(shipmentLegs.seq));
  const coarse = seesCoarseBuyerSpot(viewer, legs);
  const dest =
    s.destLat !== null && s.destLng !== null
      ? coarse
        ? { lat: round2(s.destLat), lng: round2(s.destLng) }
        : { lat: s.destLat, lng: s.destLng }
      : null;
  // Legs stored before the link backfill finished fall back to the link's road polyline.
  const linkLines = new Map(
    (
      await db
        .select({ from: hubLinks.fromHubId, to: hubLinks.toHubId, polyline: hubLinks.polyline })
        .from(hubLinks)
        .where(isNotNull(hubLinks.polyline))
    ).map((l) => [linkKey(l.from, l.to), l.polyline]),
  );
  const events = await db
    .select()
    .from(trackingEvents)
    .where(eq(trackingEvents.shipmentId, s.id))
    .orderBy(asc(trackingEvents.occurredAt), asc(trackingEvents.id));
  // A simulated delivery has no trip: its parcel is the current one once it moves.
  const current = viewer === "party" && (await isCurrentStop(s));
  const simulated = viewer === "party" && s.status === "out_for_delivery" && s.simSpeed !== null;
  const lastLocation = current || simulated ? await lastLocationOf(s) : null;
  return {
    orderId: s.orderId,
    status: s.status,
    eta: s.eta ? s.eta.toISOString() : null,
    promisedAt: s.promisedAt ? s.promisedAt.toISOString() : null,
    daysLate: lateBy(s),
    currentLegSeq: s.currentLegSeq,
    speed: s.simSpeed ?? 1,
    lastLocation,
    heading: current || lastLocation !== null,
    redelivery: await redeliveryOf(s, legs, isBuyer),
    legs: legs.map((l) => {
      // The last-mile polyline ends at the exact pin, so coarse viewers get none (toHubId is null: no link fallback).
      const polyline =
        coarse && l.mode === "last_mile"
          ? null
          : (l.polyline ?? (l.fromHubId && l.toHubId ? (linkLines.get(linkKey(l.fromHubId, l.toHubId)) ?? null) : null));
      return {
        seq: l.seq,
        from: l.fromHubId ? (hubRows.get(l.fromHubId)?.name ?? "") : SELLER,
        to: l.toHubId ? (hubRows.get(l.toHubId)?.name ?? "") : RECIPIENT,
        mode: l.mode,
        status: l.status,
        plannedMin: l.plannedMin,
        departedAt: l.departedAt ? l.departedAt.toISOString() : null,
        arrivedAt: l.arrivedAt ? l.arrivedAt.toISOString() : null,
        fromPoint: point(l.fromHubId),
        toPoint: l.toHubId ? point(l.toHubId) : dest,
        shape: legShape(l.mode, polyline),
        polyline,
      };
    }),
    events: events.map((ev) => ({
      type: ev.type,
      hubName: ev.hubId ? (hubRows.get(ev.hubId)?.name ?? null) : null,
      occurredAt: ev.occurredAt.toISOString(),
      note: ev.note,
    })),
  };
};

export const getTrackingForUser = async (orderId: string, userId: string): Promise<TrackingView | null> => {
  const db = getDb();
  const [s] = await db.select().from(shipments).where(eq(shipments.orderId, orderId));
  if (!s) return null;
  let viewer: Viewer = "party";
  if (s.buyerId !== userId && !s.sellerIds.includes(userId)) {
    const [staff] = await db.select().from(hubStaff).where(eq(hubStaff.userId, userId));
    if (!staff) return null;
    viewer = { staffHubId: staff.hubId };
  }
  return buildView(orderId, viewer, s.buyerId === userId);
};

/** How many days an order that is still under way is past its promised day; none while a new time agreed on is ahead. */
export const lateBy = (s: Pick<ShipmentRow, "status" | "promisedAt" | "redeliverTo">): number =>
  s.status === "delivered" || s.status === "cancelled" || slotPending(s, now()) ? 0 : daysLate(s.promisedAt, now());

/** One parcel on a hub's list: enough for staff to recognise it and act on it. */
export type HubShipmentItem = {
  orderId: string;
  status: string;
  nextActions: ScanType[];
  recipient: string | null;
  address: string | null;
  shipperId: string | null;
  createdAt: string;
  daysLate: number;
  /** Times it went out to the buyer and came back. */
  attempts: number;
  /** When it goes out again after a failed delivery. */
  redeliver: { from: string; to: string } | null;
  /** The leg under way, or the one it waits for at the hub. */
  nextLeg: { from: string; to: string; mode: string } | null;
  carrier: { userId: string; code: string | null; plate: string | null } | null;
  /** Airline or shipping line and number, for a leg by air or sea. */
  transport: { company: string | null; ref: string | null } | null;
  /** This hub's dispatch the parcel is part of. */
  dispatch: DispatchView | null;
  /** Whether this hub may look for someone to carry it now. */
  dispatchable: boolean;
};

/** The leg that matters now: the next one for a parcel resting at a hub, else the one under way. */
export const currentSeq = (s: { status: string; currentLegSeq: number }): number =>
  s.status === "at_hub" || s.status === "in_customs" ? s.currentLegSeq + 1 : s.currentLegSeq;

export const listHubShipments = async (
  userId: string,
): Promise<{
  hub: { code: string; name: string };
  shipments: HubShipmentItem[];
  shippers: string[];
  /** The same shippers with name and email from user-service (null when unknown). */
  shipperProfiles: { userId: string; name: string | null; email: string | null }[];
  /** For counting open offers down on the server's clock. */
  serverNow: string;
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
  const items = open.length
    ? await db
        .select({ shipmentId: dispatchItems.shipmentId, dispatchId: dispatchItems.dispatchId })
        .from(dispatchItems)
        .innerJoin(dispatches, eq(dispatches.id, dispatchItems.dispatchId))
        .where(and(eq(dispatchItems.active, true), eq(dispatches.hubId, row.hubId)))
    : [];
  const views = await dispatchViews(db, [...new Set(items.map((i) => i.dispatchId))]);
  const hubNames = new Map((await db.select({ id: hubs.id, name: hubs.name }).from(hubs)).map((h) => [h.id, h.name]));
  const carrierIds = [...new Set(legs.flatMap((l) => (l.carrierId ? [l.carrierId] : [])))];
  const carriers = carrierIds.length ? await db.select().from(shippers).where(inArray(shippers.userId, carrierIds)) : [];

  const out: HubShipmentItem[] = [];
  for (const s of open) {
    const mine = legs.filter((l) => l.shipmentId === s.id);
    const touches = mine.some(
      (l) =>
        (l.seq === s.currentLegSeq || l.seq === s.currentLegSeq + 1) &&
        (l.fromHubId === row.hubId || l.toHubId === row.hubId),
    );
    if (touches) {
      const leg = mine.find((l) => l.seq === currentSeq(s));
      const carrier = leg?.carrierId ? carriers.find((c) => c.userId === leg.carrierId) : undefined;
      const item = items.find((i) => i.shipmentId === s.id);
      const here = s.status === "created" ? leg?.toHubId : s.status === "at_hub" ? leg?.fromHubId : null;
      out.push({
        orderId: s.orderId,
        status: s.status,
        nextActions: allowedActions(s, mine, row.hubId, "hub_staff"),
        recipient: s.recipientName ?? null,
        address: seesCoarseBuyerSpot({ staffHubId: row.hubId }, mine)
          ? coarseAddress(s.destAddress ?? null)
          : (s.destAddress ?? null),
        shipperId: s.shipperId ?? null,
        createdAt: s.createdAt.toISOString(),
        daysLate: lateBy(s),
        attempts: s.attempts,
        redeliver: slotView(s),
        nextLeg: leg
          ? {
              from: leg.fromHubId ? (hubNames.get(leg.fromHubId) ?? "") : SELLER,
              to: leg.toHubId ? (hubNames.get(leg.toHubId) ?? "") : RECIPIENT,
              mode: leg.mode,
            }
          : null,
        carrier: leg?.carrierId
          ? { userId: leg.carrierId, code: carrier?.code ?? null, plate: carrier?.plate ?? null }
          : null,
        transport: leg && (leg.mode === "air" || leg.mode === "sea") ? { company: leg.transportCompany, ref: leg.transportRef } : null,
        dispatch: (item && views.get(item.dispatchId)) ?? null,
        dispatchable:
          here === row.hubId && !item && !leg?.carrierId && (leg?.mode === "road" || leg?.mode === "last_mile"),
      });
    }
  }
  const staffShippers = await db
    .select({ userId: shippers.userId })
    .from(shippers)
    .where(eq(shippers.hubId, row.hubId))
    .orderBy(asc(shippers.userId));
  const ids = staffShippers.map((r) => r.userId);
  const shipperProfiles = await Promise.all(
    ids.map(async (id) => {
      const p = await userProfile(id);
      return { userId: id, name: p?.name ?? null, email: p?.email ?? null };
    }),
  );
  return { hub: { code: row.code, name: row.name }, shipments: out, shippers: ids, shipperProfiles, serverNow: now().toISOString() };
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
    country: h.country,
    staff: staff.filter((s) => s.hubId === h.id).map((s) => s.userId),
  }));
};
