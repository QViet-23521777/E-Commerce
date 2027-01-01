import { and, asc, desc, eq, gt, inArray, ne, notInArray } from "drizzle-orm";
import { getDb } from "../db/client";
import {
  dispatchItems,
  dispatchLog,
  dispatchOffers,
  dispatches,
  hubStaff,
  hubs,
  shipmentLegs,
  shipments,
  shippers,
} from "../db/schema";
import { haversineKm } from "../gps/location";
import { sellerAddress } from "../lookup/seller";
import { UserProfile, userProfile } from "../lookup/users";
import { slotPending, slotView } from "../routing/slots";
import { ScanError, coarseAddress, currentSeq, now } from "../services/shipments";
import { pinFinder } from "../services/shippers";
import { dispatchConfig } from "./config";
import { DriverRow, driverLocations, heldLegs } from "./drivers";
import type { LogType } from "./log";
import { Areas, areasOf } from "./refusals";
import { DriverKind, DriverState, LegKind, driverState } from "./rules";

const SELLER = "Người bán"; // i18n-ignore: data, the FE translates it
const BUYER = "Người nhận"; // i18n-ignore: data, the FE translates it
const LOG_ROWS = 100;
const LEG_ROWS = 200;

type LegRow = typeof shipmentLegs.$inferSelect;

export type DriverCard = {
  userId: string;
  name: string | null;
  email: string | null;
  code: string;
  kind: DriverKind;
  plate: string | null;
  vehicleType: string | null;
  capacity: number;
  held: number;
  state: DriverState;
  onDuty: boolean;
  /** A sample account with nobody behind it. */
  sample: boolean;
  hubCode: string;
  hubName: string;
  tasks: { from: string; to: string; count: number; handedOver: boolean }[];
};
export type Incoming = {
  driver: DriverCard | null;
  company: string | null;
  ref: string | null;
  from: string;
  count: number;
  /** Null until it has left. */
  eta: string | null;
};
export type OfferView = {
  id: string;
  from: string;
  to: string;
  legKind: LegKind;
  count: number;
  distanceKm: number | null;
  /** Cities only: the driver has not accepted yet. */
  addresses: string[];
  /** How many parcels lie in which direction from the hub. */
  areas: Areas;
  /** The nearby hub that needs help, when it is not the driver's own. */
  helps: string | null;
  /** Times agreed on with buyers after a failed delivery. */
  appointments: { from: string; to: string; count: number }[];
  expiresAt: string;
  serverNow: string;
};
export type LogEntry = {
  id: string;
  type: LogType;
  hubName: string;
  driverId: string | null;
  driverCode: string | null;
  data: Record<string, unknown>;
  at: string;
};
export type DriverParcel = {
  orderId: string;
  from: string;
  to: string;
  legKind: LegKind;
  handedOver: boolean;
  /** The shop for a pickup, the buyer for the last mile, null between hubs. */
  address: string | null;
  /** The time agreed on with the buyer after a failed delivery. */
  redeliver: { from: string; to: string } | null;
  actions: ("picked_up" | "arrived")[];
};
export type LegRowView = {
  orderId: string;
  from: string;
  to: string;
  mode: string;
  status: string;
  driver: { code: string; plate: string | null } | null;
  company: string | null;
  ref: string | null;
  eta: string | null;
};

const legKindOf = (l: LegRow): LegKind => (l.mode === "last_mile" ? "last_mile" : l.fromHubId ? "transfer" : "pickup");
const etaOf = (l: LegRow): string | null =>
  l.departedAt ? new Date(l.departedAt.getTime() + l.plannedMin * 60_000).toISOString() : null;

const hubNames = async (): Promise<(id: string | null, end: "from" | "to") => string> => {
  const found = await getDb().select({ id: hubs.id, name: hubs.name }).from(hubs);
  const names = new Map(found.map((h) => [h.id, h.name]));
  return (id, end) => (id ? (names.get(id) ?? "") : end === "from" ? SELLER : BUYER);
};

// Names change rarely and every list needs them, so one lookup serves a minute.
// A failed lookup is kept briefly, or a user-service outage would slow every list.
const NAME_TTL_MS = 60_000;
const NO_NAME_TTL_MS = 10_000;
const nameCache = new Map<string, { until: number; profile: UserProfile | null }>();
export const clearNameCache = () => nameCache.clear();

export const profileOf = async (userId: string): Promise<UserProfile | null> => {
  const hit = nameCache.get(userId);
  if (hit && hit.until > Date.now()) return hit.profile;
  const profile = await userProfile(userId);
  nameCache.set(userId, { until: Date.now() + (profile ? NAME_TTL_MS : NO_NAME_TTL_MS), profile });
  return profile;
};

export const driverCards = async (drivers: DriverRow[]): Promise<DriverCard[]> => {
  if (drivers.length === 0) return [];
  const ids = drivers.map((d) => d.userId);
  const [hubRows, held, profiles, nameOf] = await Promise.all([
    getDb().select({ id: hubs.id, code: hubs.code, name: hubs.name }).from(hubs),
    heldLegs(getDb(), ids),
    Promise.all(ids.map(profileOf)),
    hubNames(),
  ]);
  const { freeRatio } = dispatchConfig();
  return drivers.map((d, i) => {
    const mine = held.filter((h) => h.leg.carrierId === d.userId);
    const hub = hubRows.find((h) => h.id === d.hubId);
    const tasks = new Map<string, DriverCard["tasks"][number]>();
    for (const { leg } of mine) {
      const handedOver = leg.status !== "pending";
      const key = `${leg.fromHubId}>${leg.toHubId}>${handedOver}`;
      const task = tasks.get(key) ?? { from: nameOf(leg.fromHubId, "from"), to: nameOf(leg.toHubId, "to"), count: 0, handedOver };
      task.count++;
      tasks.set(key, task);
    }
    return {
      userId: d.userId,
      name: profiles[i]?.name ?? null,
      email: profiles[i]?.email ?? null,
      code: d.code ?? "",
      kind: d.kind,
      plate: d.plate,
      vehicleType: d.vehicleType,
      capacity: d.capacity,
      held: mine.length,
      state: driverState({ onDuty: d.onDuty, held: mine.length, loadBase: d.loadBase }, freeRatio),
      onDuty: d.onDuty,
      sample: d.autoAccept,
      hubCode: hub?.code ?? "",
      hubName: hub?.name ?? "",
      tasks: [...tasks.values()],
    };
  });
};

const staffHub = async (staffId: string): Promise<string> => {
  const [row] = await getDb().select({ hubId: hubStaff.hubId }).from(hubStaff).where(eq(hubStaff.userId, staffId));
  if (!row) throw new ScanError(403, "Bạn không phải nhân viên của kho nào");
  return row.hubId;
};

const driverRow = async (userId: string): Promise<DriverRow> => {
  const [row] = await getDb().select().from(shippers).where(eq(shippers.userId, userId));
  if (!row) throw new ScanError(403, "Bạn không còn là shipper của kho");
  return row;
};

export const driverCard = async (userId: string): Promise<DriverCard> => (await driverCards([await driverRow(userId)]))[0];

/** The hub's own drivers, and every load on its way here whoever carries it. */
export const hubDrivers = async (staffId: string): Promise<{ drivers: DriverCard[]; incoming: Incoming[]; noShipper: boolean }> => {
  const db = getDb();
  const hubId = await staffHub(staffId);
  const mine = await db.select().from(shippers).where(eq(shippers.hubId, hubId)).orderBy(asc(shippers.code));
  const coming = await db
    .select({ leg: shipmentLegs })
    .from(shipmentLegs)
    .innerJoin(shipments, eq(shipments.id, shipmentLegs.shipmentId))
    .where(
      and(
        eq(shipmentLegs.toHubId, hubId),
        ne(shipmentLegs.status, "done"),
        notInArray(shipments.status, ["delivered", "cancelled"]),
      ),
    );
  // On the road, or promised by someone who has not set off yet.
  const legs = coming.map((r) => r.leg).filter((l) => l.status === "in_transit" || l.carrierId);
  const carrierIds = [...new Set(legs.flatMap((l) => (l.carrierId ? [l.carrierId] : [])))];
  const carriers = carrierIds.length ? await db.select().from(shippers).where(inArray(shippers.userId, carrierIds)) : [];
  const cards = await driverCards([...mine, ...carriers.filter((c) => c.hubId !== hubId)]);
  const nameOf = await hubNames();
  const groups = new Map<string, Incoming>();
  for (const l of legs) {
    const key = [l.carrierId, l.fromHubId, l.transportCompany, l.transportRef].join("|");
    const group = groups.get(key) ?? {
      driver: cards.find((c) => c.userId === l.carrierId) ?? null,
      company: l.transportCompany,
      ref: l.transportRef,
      from: nameOf(l.fromHubId, "from"),
      count: 0,
      eta: null,
    };
    group.count++;
    const eta = etaOf(l);
    if (eta && (!group.eta || eta > group.eta)) group.eta = eta;
    groups.set(key, group);
  }
  const incoming = [...groups.values()].sort((a, b) => (a.eta ?? "9").localeCompare(b.eta ?? "9"));
  const [hub] = await db.select({ type: hubs.type }).from(hubs).where(eq(hubs.id, hubId));
  const noShipper = hub?.type === "delivery" && !mine.some((m) => m.kind === "shipper");
  return { drivers: cards.filter((c) => mine.some((m) => m.userId === c.userId)), incoming, noShipper };
};

const readLog = async (where?: ReturnType<typeof and>): Promise<LogEntry[]> => {
  const found = await getDb()
    .select({ log: dispatchLog, hubName: hubs.name, driverCode: shippers.code })
    .from(dispatchLog)
    .innerJoin(hubs, eq(hubs.id, dispatchLog.hubId))
    .leftJoin(shippers, eq(shippers.userId, dispatchLog.driverId))
    .where(where)
    .orderBy(desc(dispatchLog.createdAt), desc(dispatchLog.id))
    .limit(LOG_ROWS);
  return found.map(({ log, hubName, driverCode }) => ({
    id: log.id,
    type: log.type as LogType,
    hubName,
    driverId: log.driverId,
    driverCode,
    data: log.data,
    at: log.createdAt.toISOString(),
  }));
};

export const hubDriverLog = async (staffId: string, driverId: string): Promise<LogEntry[]> => {
  const hubId = await staffHub(staffId);
  const [driver] = await getDb().select({ hubId: shippers.hubId }).from(shippers).where(eq(shippers.userId, driverId));
  if (driver?.hubId !== hubId) throw new ScanError(404, "Không tìm thấy người chở này ở kho của bạn");
  return readLog(and(eq(dispatchLog.driverId, driverId), eq(dispatchLog.hubId, hubId)));
};

export const driverLog = async (driverId: string): Promise<LogEntry[]> => {
  await driverRow(driverId);
  return readLog(eq(dispatchLog.driverId, driverId));
};

export const adminLog = () => readLog();

export const adminDrivers = async (): Promise<DriverCard[]> =>
  driverCards(await getDb().select().from(shippers).orderBy(asc(shippers.hubId), asc(shippers.code)));

/** The leg each open parcel is on, or waits to start, most recently changed first. */
export const adminLegs = async (): Promise<LegRowView[]> => {
  const db = getDb();
  const open = await db
    .select()
    .from(shipments)
    .where(notInArray(shipments.status, ["delivered", "cancelled"]))
    .orderBy(desc(shipments.updatedAt))
    .limit(LEG_ROWS);
  if (open.length === 0) return [];
  const legs = await db.select().from(shipmentLegs).where(inArray(shipmentLegs.shipmentId, open.map((s) => s.id)));
  const carrierIds = [...new Set(legs.flatMap((l) => (l.carrierId ? [l.carrierId] : [])))];
  const carriers = carrierIds.length ? await db.select().from(shippers).where(inArray(shippers.userId, carrierIds)) : [];
  const nameOf = await hubNames();
  return open.flatMap((s) => {
    const leg = legs.find((l) => l.shipmentId === s.id && l.seq === currentSeq(s));
    if (!leg) return [];
    const driver = carriers.find((c) => c.userId === leg.carrierId);
    return [
      {
        orderId: s.orderId,
        from: nameOf(leg.fromHubId, "from"),
        to: nameOf(leg.toHubId, "to"),
        mode: leg.mode,
        status: leg.status,
        driver: driver ? { code: driver.code ?? "", plate: driver.plate } : null,
        company: leg.transportCompany,
        ref: leg.transportRef,
        eta: etaOf(leg),
      },
    ];
  });
};

export const driverParcels = async (driverId: string): Promise<DriverParcel[]> => {
  const held = await heldLegs(getDb(), [driverId]);
  const nameOf = await hubNames();
  // One question per shop, however many of its parcels are on the truck.
  const shops = [...new Set(held.flatMap((h) => (legKindOf(h.leg) === "pickup" ? h.shipment.sellerIds.slice(0, 1) : [])))];
  const addresses = new Map(await Promise.all(shops.map(async (id) => [id, (await sellerAddress(id)) || null] as const)));
  return held.map(({ leg, shipment }) => {
    const legKind = legKindOf(leg);
    const handedOver = leg.status !== "pending";
    return {
      orderId: shipment.orderId,
      from: nameOf(leg.fromHubId, "from"),
      to: nameOf(leg.toHubId, "to"),
      legKind,
      handedOver,
      address:
        legKind === "last_mile"
          ? shipment.destAddress
          : legKind === "pickup"
            ? (addresses.get(shipment.sellerIds[0]) ?? null)
            : null,
      redeliver: legKind === "last_mile" ? slotView(shipment) : null,
      actions: legKind === "last_mile" ? [] : handedOver ? ["arrived"] : legKind === "pickup" ? ["picked_up"] : [],
    } satisfies DriverParcel;
  });
};

/** Times agreed on with buyers, earliest first, and how many parcels each. */
const appointmentsOf = (parcels: { redeliverFrom: Date | null; redeliverTo: Date | null }[]): OfferView["appointments"] => {
  const out = new Map<string, OfferView["appointments"][number]>();
  for (const p of parcels) {
    const slot = slotView(p)!;
    out.set(slot.from, { ...slot, count: (out.get(slot.from)?.count ?? 0) + 1 });
  }
  return [...out.values()].sort((a, b) => (a.from < b.from ? -1 : 1));
};

/** The offer waiting for this driver's answer, or null. */
export const currentOffer = async (driverId: string): Promise<OfferView | null> => {
  const db = getDb();
  const driver = await driverRow(driverId);
  const at = now();
  const [row] = await db
    .select({ offer: dispatchOffers, d: dispatches })
    .from(dispatchOffers)
    .innerJoin(dispatches, eq(dispatches.id, dispatchOffers.dispatchId))
    .where(and(eq(dispatchOffers.driverId, driverId), eq(dispatchOffers.status, "open"), gt(dispatchOffers.expiresAt, at)));
  if (!row) return null;
  const parcels = await db
    .select({ address: shipments.destAddress, destLat: shipments.destLat, destLng: shipments.destLng, redeliverFrom: shipments.redeliverFrom, redeliverTo: shipments.redeliverTo })
    .from(dispatchItems)
    .innerJoin(shipments, eq(shipments.id, dispatchItems.shipmentId))
    .where(and(eq(dispatchItems.dispatchId, row.d.id), eq(dispatchItems.active, true)));
  const [hub] = await db.select().from(hubs).where(eq(hubs.id, row.d.hubId));
  const point = (await driverLocations([driverId])).get(driverId);
  const nameOf = await hubNames();
  const pin = await pinFinder(db);
  const toBuyer = row.d.legKind === "last_mile";
  return {
    id: row.offer.id,
    from: row.d.legKind === "pickup" ? SELLER : hub.name,
    to: nameOf(row.d.toHubId, "to"),
    legKind: row.d.legKind,
    count: parcels.length,
    distanceKm: point ? haversineKm(point, hub) : null,
    addresses:
      row.d.legKind === "last_mile"
        ? [...new Set(parcels.map((p) => coarseAddress(p.address)).filter((a): a is string => !!a))]
        : [],
    areas: toBuyer ? areasOf(hub, parcels.flatMap((p) => (pin(p) ? [{ at: pin(p)! }] : []))) : {},
    helps: toBuyer && driver.hubId !== row.d.hubId ? hub.name : null,
    appointments: appointmentsOf(row.d.legKind === "last_mile" ? parcels.filter((p) => slotPending(p, at)) : []),
    expiresAt: row.offer.expiresAt.toISOString(),
    serverNow: at.toISOString(),
  };
};
