import { and, asc, count, eq, gt, inArray, or, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { dispatchItems, dispatchOffers, dispatches, hubStaff, hubs, shipmentLegs, shipments, shippers } from "../db/schema";
import { haversineKm } from "../gps/location";
import { bookUnanswered } from "../services/redelivery";
import { ScanError, now } from "../services/shipments";
import { dispatchConfig } from "./config";
import { driverLocations, driversHeadingTo, endWaits, heldCounts, heldLegs, isUniqueViolation } from "./drivers";
import { Db, Tx, addLog, changedWithin, pushChange } from "./log";
import { insertNote } from "./agent";
import { fetchesOnlyFor, judge, lenderKm, lendersFor, loadOf, refusedThese, toldBy, type Told } from "./recall";
import { AREAS, Area, LATER_MIN, REASONS, Reason, suits } from "./refusals";
import { Candidate, LegKind, mayCarry, pickNext } from "./rules";

/** Who opened a dispatch nobody at the hub asked for. */
export const AGENT = "agent";

// Row locks always go dispatch, driver, parcels. See lockDriver for the other entry.

export type DispatchRow = typeof dispatches.$inferSelect;
type OfferRow = typeof dispatchOffers.$inferSelect;

export type DispatchView = {
  id: string;
  status: "offering" | "waiting" | "accepted" | "cancelled";
  legKind: LegKind;
  orderIds: string[];
  driverId: string | null;
  offeredTo: string | null;
  expiresAt: string | null;
};

const MAX_PARCELS = 1000;
const GONE = "Đơn này đã chuyển cho người khác";

/** Views of several dispatches at once, keyed by id; only parcels still part of them. */
export const dispatchViews = async (db: Db | Tx, ids: string[]): Promise<Map<string, DispatchView>> => {
  if (ids.length === 0) return new Map();
  const found = await db.select().from(dispatches).where(inArray(dispatches.id, ids));
  const items = await db
    .select({ dispatchId: dispatchItems.dispatchId, orderId: shipments.orderId })
    .from(dispatchItems)
    .innerJoin(shipments, eq(shipments.id, dispatchItems.shipmentId))
    .where(and(inArray(dispatchItems.dispatchId, ids), eq(dispatchItems.active, true)))
    .orderBy(asc(shipments.orderId));
  const open = await db
    .select()
    .from(dispatchOffers)
    .where(and(inArray(dispatchOffers.dispatchId, ids), eq(dispatchOffers.status, "open")));
  return new Map(
    found.map((d) => {
      const offer = open.find((o) => o.dispatchId === d.id);
      return [
        d.id,
        {
          id: d.id,
          status: d.status,
          legKind: d.legKind,
          orderIds: items.filter((i) => i.dispatchId === d.id).map((i) => i.orderId),
          driverId: d.driverId,
          offeredTo: offer?.driverId ?? null,
          expiresAt: offer?.expiresAt.toISOString() ?? null,
        },
      ];
    }),
  );
};

const viewOf = async (tx: Tx, id: string) => (await dispatchViews(tx, [id])).get(id)!;

const hubOfStaff = async (tx: Tx, staffId: string): Promise<string> => {
  const [row] = await tx.select({ hubId: hubStaff.hubId }).from(hubStaff).where(eq(hubStaff.userId, staffId));
  if (!row) throw new ScanError(403, "Bạn không phải nhân viên của kho nào");
  return row.hubId;
};

export const activeCount = async (tx: Tx, dispatchId: string): Promise<number> => {
  const [r] = await tx
    .select({ n: count() })
    .from(dispatchItems)
    .where(and(eq(dispatchItems.dispatchId, dispatchId), eq(dispatchItems.active, true)));
  return r.n;
};

/** Everyone who could take this leg: the hub's own drivers, and others already on the way to its destination. */
export const loadCandidates = async (tx: Tx, d: DispatchRow): Promise<Candidate[]> => {
  const toward =
    d.legKind === "last_mile"
      ? new Set<string>()
      : new Set(await driversHeadingTo(tx, d.toHubId!));
  const lenders = d.borrow ? await lendersFor(tx, d.hubId) : [];
  const drivers = await tx
    .select()
    .from(shippers)
    .where(or(eq(shippers.hubId, d.hubId), inArray(shippers.userId, [...toward, ...lenders.map((l) => l.row.userId)])));
  const ids = drivers.map((r) => r.userId);
  if (ids.length === 0) return [];
  const held = await heldCounts(tx, ids);
  const offers = await tx
    .select()
    .from(dispatchOffers)
    .where(
      and(
        inArray(dispatchOffers.driverId, ids),
        or(eq(dispatchOffers.status, "open"), and(eq(dispatchOffers.dispatchId, d.id), eq(dispatchOffers.round, d.round))),
      ),
    );
  const at = await driverLocations(ids);
  const [hub] = await tx.select({ lat: hubs.lat, lng: hubs.lng }).from(hubs).where(eq(hubs.id, d.hubId));
  const lentKm = await lenderKm(lenders, hub);
  const unsuited = await unsuitedFor(tx, d, ids);
  return drivers.map((r) => {
    const point = at.get(r.userId);
    return {
      userId: r.userId,
      ownHub: r.hubId === d.hubId,
      lent: lentKm.has(r.userId),
      helping: lenders.some((l) => l.helping && l.row.userId === r.userId),
      unsuited: unsuited.has(r.userId),
      kind: r.kind,
      onDuty: r.onDuty,
      held: held.get(r.userId) ?? 0,
      loadBase: r.loadBase,
      capacity: r.capacity,
      headingThere: toward.has(r.userId),
      distanceKm: point ? haversineKm(point, hub) : (lentKm.get(r.userId) ?? null),
      lastOfferedAt: r.lastOfferedAt,
      hasOpenOffer: offers.some((o) => o.driverId === r.userId && o.status === "open"),
      past: offers
        .filter((o) => o.driverId === r.userId && o.dispatchId === d.id && o.round === d.round)
        .map((o) => ({ status: o.status, wasBusy: o.wasBusy })),
    };
  });
};

/**
 * Who should not get this load after what they said. Only for the assistant's own
 * loads: a hub that sends one out asks whom it likes.
 */
const unsuitedFor = async (tx: Tx, d: DispatchRow, ids: string[]): Promise<Set<string>> => {
  if (d.createdBy !== AGENT) return new Set();
  const told = await toldBy(tx, ids, d.id);
  const when = now();
  const { facts, parcels } = told.size > 0 || d.tries > 0 ? await loadOf(tx, d, when) : { facts: null, parcels: [] };
  // Parcels already offered in another load: a "no" then still stands, unless the reason allows this one.
  const before = d.tries > 0 ? await refusedThese(tx, parcels.map((p) => p.id)) : new Set<string>();
  const allows = (t: Told) => suits(t.limit, facts!, when.getTime());
  return new Set(ids.filter((id) => {
    const t = told.get(id);
    return t && !allows(t) ? true : before.has(id) && (!t || t.reason === "other");
  }));
};

/** Asks the next person. The caller holds the dispatch lock and has made sure no offer is open. */
const offerNext = async (tx: Tx, d: DispatchRow): Promise<void> => {
  const cfg = dispatchConfig();
  const size = await activeCount(tx, d.id);
  let candidates = await loadCandidates(tx, d);
  for (;;) {
    const pick = pickNext({ legKind: d.legKind, size, firstDriverId: d.firstDriverId }, candidates, cfg);
    if (!pick) {
      if (d.status !== "waiting") {
        await tx.update(dispatches).set({ status: "waiting" }).where(eq(dispatches.id, d.id));
        await addLog(tx, { type: "dispatch_waiting", hubId: d.hubId, dispatchId: d.id, data: { count: size } });
      }
      return;
    }
    // Never wait here: we may already hold another driver. Someone changing this
    // one right now just means the loop tries again in a second.
    const [driver] = await tx.select().from(shippers).where(eq(shippers.userId, pick.userId)).for("update", { skipLocked: true });
    if (!driver) return;
    // They may have changed between the choice and the lock.
    const chosen = candidates.find((c) => c.userId === pick.userId)!;
    const same =
      driver.onDuty &&
      (driver.hubId === d.hubId) === chosen.ownHub &&
      driver.kind === chosen.kind &&
      driver.capacity === chosen.capacity;
    const at = now();
    const [offer] = same
      ? await tx
          .insert(dispatchOffers)
          .values({
            dispatchId: d.id,
            round: d.round,
            driverId: pick.userId,
            wasBusy: pick.wasBusy,
            createdAt: at,
            expiresAt: new Date(at.getTime() + (pick.wasBusy ? cfg.busyMs : cfg.freeMs)),
          })
          .onConflictDoNothing()
          .returning()
      : [];
    if (!offer) {
      candidates = candidates.map((c) => (c.userId === pick.userId ? { ...c, hasOpenOffer: true } : c));
      continue;
    }
    await tx.update(shippers).set({ lastOfferedAt: at }).where(eq(shippers.userId, pick.userId));
    await tx.update(dispatches).set({ status: "offering" }).where(eq(dispatches.id, d.id));
    await addLog(tx, {
      type: "offer_sent",
      hubId: d.hubId,
      driverId: pick.userId,
      dispatchId: d.id,
      data: { count: size, expiresAt: offer.expiresAt.toISOString() },
    });
    return;
  }
};

/** While lenders were answering, other loads of this hub may have settled for waiting: look at those again. */
const lenderAnswered = async (tx: Tx, d: DispatchRow): Promise<void> => {
  if (d.borrow) await endWaits(tx, [d.hubId]);
};

const closeOffer = (tx: Tx, offerId: string, status: "declined" | "expired" | "cancelled") =>
  tx.update(dispatchOffers).set({ status, answeredAt: now() }).where(eq(dispatchOffers.id, offerId));

const openOfferOf = async (tx: Tx, dispatchId: string): Promise<OfferRow | undefined> =>
  (
    await tx
      .select()
      .from(dispatchOffers)
      .where(and(eq(dispatchOffers.dispatchId, dispatchId), eq(dispatchOffers.status, "open")))
  )[0];

export const createDispatch = (staffId: string, orderIds: string[], driverId?: string): Promise<DispatchView> =>
  openDispatch({ createdBy: staffId, orderIds, driverId, hubOf: (tx) => hubOfStaff(tx, staffId) });

/**
 * `preferred` is only a hint: someone who cannot take it is passed over, where
 * `driverId` refuses the whole dispatch. `then` runs last, in the same transaction;
 * `check` runs once the parcels are locked.
 */
export const openDispatch = (o: OpenDispatch): Promise<DispatchView> => getDb().transaction((tx) => openDispatchIn(tx, o));

type OpenDispatch = {
  createdBy: string;
  orderIds: string[];
  hubOf: (tx: Tx) => Promise<string>;
  driverId?: string;
  preferred?: string;
  check?: (tx: Tx) => Promise<void>;
  /** Part of a load the assistant divided: kept even when nobody could take it yet. */
  part?: { tries: number; borrow: boolean };
  then?: (tx: Tx, d: DispatchRow, view: DispatchView) => Promise<void>;
};

/** The same inside a transaction of the caller's. */
export const openDispatchIn = async (tx: Tx, o: OpenDispatch): Promise<DispatchView> => {
  const { orderIds, driverId } = o;
  if (orderIds.length === 0 || orderIds.length > MAX_PARCELS) throw new ScanError(400, `Hãy chọn từ 1 đến ${MAX_PARCELS} kiện`);
  if (new Set(orderIds).size !== orderIds.length) throw new ScanError(400, "Danh sách kiện bị trùng");
  try {
    const hubId = await o.hubOf(tx);
    // Nobody can see the new dispatch yet, so locking parcels first is safe here.
    const parcels = await tx
      .select()
      .from(shipments)
      .where(inArray(shipments.orderId, orderIds))
      .orderBy(asc(shipments.orderId))
      .for("update");
    const missing = orderIds.find((id) => !parcels.some((p) => p.orderId === id));
    if (missing) throw new ScanError(404, `Không tìm thấy đơn ${missing}`);
    await o.check?.(tx);
    const ids = parcels.map((p) => p.id);
    const legs = await tx.select().from(shipmentLegs).where(inArray(shipmentLegs.shipmentId, ids));
    const taken = await tx
      .select({ shipmentId: dispatchItems.shipmentId })
      .from(dispatchItems)
      .where(and(inArray(dispatchItems.shipmentId, ids), eq(dispatchItems.active, true)));

    const wanted = parcels.map((p) => {
      const seq = p.status === "created" ? 1 : p.currentLegSeq + 1;
      const leg = legs.find((l) => l.shipmentId === p.id && l.seq === seq);
      const here = p.status === "created" ? leg?.toHubId : leg?.fromHubId;
      if (!leg || (p.status !== "created" && p.status !== "at_hub") || here !== hubId) {
        throw new ScanError(400, `Đơn ${p.orderId} không chờ giao ở kho của bạn`);
      }
      if (leg.mode === "air" || leg.mode === "sea") {
        throw new ScanError(400, `Đơn ${p.orderId} đi bằng máy bay hoặc tàu biển, không cần giao cho người chở`);
      }
      if (leg.carrierId || taken.some((t) => t.shipmentId === p.id)) {
        throw new ScanError(409, `Đơn ${p.orderId} đang được giao cho người khác`);
      }
      const legKind: LegKind = p.status === "created" ? "pickup" : leg.mode === "last_mile" ? "last_mile" : "transfer";
      return { shipmentId: p.id, legSeq: seq, toHubId: leg.toHubId, legKind };
    });
    const { legKind, toHubId } = wanted[0];
    if (wanted.some((w) => w.legKind !== legKind || w.toHubId !== toHubId)) {
      throw new ScanError(400, "Các kiện phải cùng điểm đến kế tiếp");
    }

    const [d] = await tx
      .insert(dispatches)
      .values({ hubId, toHubId, legKind, status: "offering", firstDriverId: driverId ?? o.preferred ?? null, createdBy: o.createdBy, tries: o.part?.tries ?? 0, borrow: o.part?.borrow ?? false, createdAt: now() })
      .returning();
    await tx.insert(dispatchItems).values(wanted.map((w) => ({ dispatchId: d.id, shipmentId: w.shipmentId, legSeq: w.legSeq })));

    const all = await loadCandidates(tx, d);
    const able = all.filter((c) => mayCarry(legKind, c));
    // Without anyone big enough here, a nearby hub's shipper may still help.
    const helped = o.part !== undefined || (o.createdBy === AGENT && legKind === "last_mile" && (await lendersFor(tx, hubId)).length > 0);
    if (able.length === 0 && !helped) {
      throw new ScanError(
        409,
        all.length === 0
          ? "Kho chưa có người chở, hãy nhờ admin thêm"
          : "Kho chưa có shipper giao tới khách, hãy nhờ admin thêm",
      );
    }
    if (!helped && able.every((c) => c.capacity < wanted.length)) {
      throw new ScanError(409, `Không ai chở đủ ${wanted.length} kiện, hãy chia nhỏ`);
    }
    if (driverId !== undefined) {
      const named = able.find((c) => c.userId === driverId);
      if (!named) throw new ScanError(400, "Người này không chở được chặng này");
      if (!named.onDuty) throw new ScanError(400, "Người này đang nghỉ");
      if (named.capacity - named.held < wanted.length) throw new ScanError(400, "Người này không còn đủ chỗ");
      if (named.hasOpenOffer) throw new ScanError(400, "Người này đang trả lời một đơn khác");
    }
    await offerNext(tx, d);
    const view = await viewOf(tx, d.id);
    await o.then?.(tx, d, view);
    return view;
  } catch (e) {
    if (isUniqueViolation(e)) throw new ScanError(409, "Có kiện đang được giao cho người khác");
    throw e;
  }
};

export const acceptOffer = async (offerId: string, driverId: string): Promise<DispatchView> => {
  // A refusal that also moves the dispatch on must commit, so it is returned, not thrown.
  const result = await getDb().transaction(async (tx): Promise<DispatchView | ScanError> => {
    const [ref] = await tx.select().from(dispatchOffers).where(eq(dispatchOffers.id, offerId));
    if (!ref || ref.driverId !== driverId) return new ScanError(409, GONE);
    const [d] = await tx.select().from(dispatches).where(eq(dispatches.id, ref.dispatchId)).for("update");
    const [driver] = await tx.select().from(shippers).where(eq(shippers.userId, driverId)).for("update");
    const [offer] = await tx.select().from(dispatchOffers).where(eq(dispatchOffers.id, offerId));
    if (offer.status === "accepted") return viewOf(tx, d.id);
    const at = now();
    if (offer.status !== "open" || offer.expiresAt <= at || !driver || !driver.onDuty) return new ScanError(409, GONE);

    const pass = async (message: string) => {
      await closeOffer(tx, offerId, "cancelled");
      await offerNext(tx, d);
      await lenderAnswered(tx, d);
      return new ScanError(409, message);
    };
    const lent = driver.hubId !== d.hubId;
    if (d.legKind === "last_mile" && (driver.kind !== "shipper" || (lent && !d.borrow))) {
      return pass("Bạn không chở được chặng này");
    }
    const itemIds = await tx.select({ id: dispatchItems.shipmentId }).from(dispatchItems).where(eq(dispatchItems.dispatchId, d.id));
    await tx
      .select({ id: shipments.id })
      .from(shipments)
      .where(inArray(shipments.id, itemIds.map((i) => i.id)))
      .orderBy(asc(shipments.orderId))
      .for("update");
    // Only now: a parcel may have been released while we waited for its lock.
    const items = await tx
      .select()
      .from(dispatchItems)
      .where(and(eq(dispatchItems.dispatchId, d.id), eq(dispatchItems.active, true)));
    if (items.length === 0) return new ScanError(409, "Đơn này không còn nữa");
    const held = (await heldCounts(tx, [driverId])).get(driverId) ?? 0;
    // Lent out only while they had nothing to do at home; more from this same hub is fine.
    if (d.legKind === "last_mile" && lent && held > 0 && !fetchesOnlyFor(d.hubId, await heldLegs(tx, [driverId]))) return pass("Bạn vừa nhận việc khác nên không giúp được kho này");
    if (held + items.length > driver.capacity) return pass("Bạn không còn đủ chỗ cho đơn này");

    // One dispatch means one leg number per parcel, but not the same number for all.
    for (const seq of new Set(items.map((i) => i.legSeq))) {
      await tx
        .update(shipmentLegs)
        .set({ carrierId: driverId, carrierDoneAt: null })
        .where(
          and(
            inArray(shipmentLegs.shipmentId, items.filter((i) => i.legSeq === seq).map((i) => i.shipmentId)),
            eq(shipmentLegs.seq, seq),
          ),
        );
    }
    await tx.update(shippers).set({ loadBase: held + items.length }).where(eq(shippers.userId, driverId));
    await tx.update(dispatchOffers).set({ status: "accepted", answeredAt: at }).where(eq(dispatchOffers.id, offerId));
    await tx.update(dispatches).set({ status: "accepted", driverId, closedAt: at }).where(eq(dispatches.id, d.id));
    await addLog(tx, {
      type: "offer_accepted",
      hubId: d.hubId,
      driverId,
      dispatchId: d.id,
      notifyHubIds: [d.toHubId],
      data: { count: items.length },
    });
    await tellWaitingBuyers(tx, d.id, items.map((i) => i.shipmentId));
    await lenderAnswered(tx, d);
    if (d.legKind === "last_mile" && lent) {
      const [to] = await tx.select({ code: hubs.code }).from(hubs).where(eq(hubs.id, d.hubId));
      // Without the load: it is not on their hub's list.
      await insertNote(tx, { hubId: driver.hubId, dispatchId: null, driverId: null, kind: "lent", data: { driverCode: driver.code ?? undefined, count: items.length, hubCode: to.code }, detail: null });
    }
    return viewOf(tx, d.id);
  });
  if (result instanceof ScanError) throw result;
  return result;
};

export type Why = { reason: Reason; value: number | null; area: Area | null; text: string | null };
const badWhy = () => new ScanError(400, "Lý do từ chối không hợp lệ");
const MAX_WHY = 200;

/** What a driver may send along with a "no"; nothing at all is fine too. */
export const whyOf = (body: Record<string, unknown>): Why | undefined => {
  const { reason, value, area, text } = body;
  if (reason === undefined || reason === null) return undefined;
  if (!REASONS.includes(reason as Reason)) throw badWhy();
  const r = reason as Reason;
  const n = r === "many" || r === "later" ? value : null;
  if (r === "many" && (!Number.isInteger(n) || (n as number) < 1 || (n as number) > MAX_PARCELS)) throw badWhy();
  if (r === "later" && !(LATER_MIN as readonly unknown[]).includes(n)) throw badWhy();
  if (r === "direction" && (area === "near" || !AREAS.includes(area as Area))) throw badWhy();
  const words = r === "other" && typeof text === "string" ? text.trim() : "";
  if (r === "other" && (!words || words.length > MAX_WHY || words.includes("\0"))) throw badWhy();
  return { reason: r, value: n as number | null, area: r === "direction" ? (area as Area) : null, text: words || null };
};

/** The reason and what the numbers say about it, stored with the offer. */
export const reasonCols = async (tx: Tx, d: DispatchRow, driverId: string, w: Why, at: Date) => {
  const [driver] = await tx.select().from(shippers).where(eq(shippers.userId, driverId));
  const facts = await judge(tx, d, driver, { reason: w.reason, value: w.value, area: w.area, at: at.getTime() });
  if (w.reason === "many" && w.value! >= facts.count) throw badWhy();
  // A load for one shop or one hub cannot be made nearer, or go another way.
  if (w.reason === "far" && d.legKind !== "last_mile") throw badWhy();
  if (w.reason === "direction" && !facts.areas[w.area!]) throw badWhy();
  return { reason: w.reason, reasonValue: w.value, reasonArea: w.area, reasonFacts: facts };
};

export const declineOffer = async (offerId: string, driverId: string, why?: Why): Promise<void> =>
  getDb().transaction(async (tx) => {
    const [ref] = await tx.select().from(dispatchOffers).where(eq(dispatchOffers.id, offerId));
    if (!ref || ref.driverId !== driverId) throw new ScanError(409, GONE);
    const [d] = await tx.select().from(dispatches).where(eq(dispatches.id, ref.dispatchId)).for("update");
    const [offer] = await tx.select().from(dispatchOffers).where(eq(dispatchOffers.id, offerId));
    if (offer.status === "accepted") throw new ScanError(409, "Bạn đã nhận đơn này");
    if (offer.status !== "open") return;
    const cols = why ? { ...(await reasonCols(tx, d, driverId, why, now())), reasonText: why.text } : null;
    await closeOffer(tx, offerId, "declined");
    if (cols) await tx.update(dispatchOffers).set(cols).where(eq(dispatchOffers.id, offerId));
    // Their own words stay out of the log, which the hub reads.
    const data = cols ? Object.fromEntries(Object.entries({ reason: cols.reason, value: cols.reasonValue, area: cols.reasonArea }).filter(([, v]) => v !== null)) : {};
    await addLog(tx, { type: "offer_declined", hubId: d.hubId, driverId, dispatchId: d.id, data });
    await offerNext(tx, d);
    await lenderAnswered(tx, d);
  });

const lockOwnDispatch = async (tx: Tx, staffId: string, dispatchId: string): Promise<DispatchRow> => {
  const hubId = await hubOfStaff(tx, staffId);
  const [d] = await tx.select().from(dispatches).where(eq(dispatches.id, dispatchId)).for("update");
  if (!d || d.hubId !== hubId) throw new ScanError(404, "Không tìm thấy lượt giao việc");
  return d;
};

/** Buyers choosing a new time after a failed delivery see whether someone has their parcel. */
const tellWaitingBuyers = async (tx: Tx, dispatchId: string, shipmentIds: string[]): Promise<void> => {
  if (shipmentIds.length === 0) return;
  const buyers = await tx
    .select({ id: shipments.buyerId })
    .from(shipments)
    .where(and(inArray(shipments.id, shipmentIds), gt(shipments.attempts, 0)));
  if (buyers.length > 0) await pushChange(tx, "redelivery", null, buyers.map((b) => b.id), dispatchId);
};

export const cancelDispatch = async (staffId: string, dispatchId: string): Promise<void> =>
  getDb().transaction(async (tx) => {
    const d = await lockOwnDispatch(tx, staffId, dispatchId);
    if (d.status === "cancelled") return;
    const at = now();
    if (d.status !== "accepted") {
      const offer = await openOfferOf(tx, d.id);
      if (offer) await closeOffer(tx, offer.id, "cancelled");
      const left = await tx
        .update(dispatchItems)
        .set({ active: false })
        .where(and(eq(dispatchItems.dispatchId, d.id), eq(dispatchItems.active, true)))
        .returning({ id: dispatchItems.shipmentId });
      await tellWaitingBuyers(tx, d.id, left.map((i) => i.id));
      await tx.update(dispatches).set({ status: "cancelled", closedAt: at }).where(eq(dispatches.id, d.id));
      await addLog(tx, { type: "dispatch_cancelled", hubId: d.hubId, driverId: offer?.driverId, dispatchId: d.id });
      return;
    }

    const freed = await releaseUndeparted(tx, d);
    if (freed === 0) throw new ScanError(409, "Hàng đã bàn giao, không huỷ được");
    if ((await activeCount(tx, d.id)) === 0) {
      await tx.update(dispatches).set({ status: "cancelled", closedAt: at }).where(eq(dispatches.id, d.id));
    }
    await addLog(tx, {
      type: "dispatch_cancelled",
      hubId: d.hubId,
      driverId: d.driverId,
      dispatchId: d.id,
      notifyHubIds: [d.toHubId],
      data: { count: freed },
    });
  });

/**
 * Takes back the parcels of an accepted dispatch that have not left yet. The
 * caller holds the dispatch lock; this locks the driver, then the parcels.
 */
export const releaseUndeparted = async (tx: Tx, d: DispatchRow): Promise<number> => {
  await tx.select({ id: shippers.userId }).from(shippers).where(eq(shippers.userId, d.driverId!)).for("update");
  const items = await tx
    .select({ id: dispatchItems.id, shipmentId: dispatchItems.shipmentId, legSeq: dispatchItems.legSeq })
    .from(dispatchItems)
    .where(and(eq(dispatchItems.dispatchId, d.id), eq(dispatchItems.active, true)));
  if (items.length === 0) return 0;
  await tx
    .select({ id: shipments.id })
    .from(shipments)
    .where(inArray(shipments.id, items.map((i) => i.shipmentId)))
    .orderBy(asc(shipments.orderId))
    .for("update");
  const freed: string[] = [];
  for (const i of items) {
    const done = await tx
      .update(shipmentLegs)
      .set({ carrierId: null })
      .where(
        and(
          eq(shipmentLegs.shipmentId, i.shipmentId),
          eq(shipmentLegs.seq, i.legSeq),
          eq(shipmentLegs.status, "pending"),
          eq(shipmentLegs.carrierId, d.driverId!),
        ),
      )
      .returning({ id: shipmentLegs.id });
    if (done.length === 0) continue;
    await tx.update(dispatchItems).set({ active: false }).where(eq(dispatchItems.id, i.id));
    freed.push(i.shipmentId);
  }
  // Parcels taken back were never delivered, so they must not make the driver look nearly done.
  if (freed.length > 0) {
    await tx
      .update(shippers)
      .set({ loadBase: sql`greatest(${shippers.loadBase} - ${freed.length}, 0)` })
      .where(eq(shippers.userId, d.driverId!));
  }
  await tellWaitingBuyers(tx, d.id, freed);
  return freed.length;
};

/** Asks everyone again from the start, declined or not. */
export const retryDispatch = async (staffId: string, dispatchId: string): Promise<DispatchView> =>
  getDb().transaction(async (tx) => {
    const d = await lockOwnDispatch(tx, staffId, dispatchId);
    // A load of the assistant's becomes the hub's: everyone is asked, and the assistant leaves it alone.
    const own = { createdBy: staffId, borrow: false, nextAt: null };
    if (d.createdBy === AGENT && (d.status === "offering" || d.status === "waiting")) {
      await tx.update(dispatches).set(own).where(eq(dispatches.id, d.id));
      Object.assign(d, own);
    }
    return retryLocked(tx, d);
  });

/** The same for the dispatch assistant, which belongs to no hub; `then` runs in the same transaction. */
export const retryDispatchAsAgent = async (
  dispatchId: string,
  then: (tx: Tx, d: DispatchRow, view: DispatchView) => Promise<void>,
): Promise<DispatchView> =>
  getDb().transaction(async (tx) => {
    const [d] = await tx.select().from(dispatches).where(eq(dispatches.id, dispatchId)).for("update");
    if (!d) throw new ScanError(404, "Không tìm thấy lượt giao việc");
    const view = await retryLocked(tx, d);
    await then(tx, d, view);
    return view;
  });

export const retryLocked = async (tx: Tx, d: DispatchRow, first: { driverId: string; tries: number } | null = null): Promise<DispatchView> => {
  if (d.status === "accepted") throw new ScanError(409, "Đơn này đã có người nhận");
  if (d.status === "cancelled") throw new ScanError(409, "Lượt giao việc đã huỷ");
  const offer = await openOfferOf(tx, d.id);
  if (offer) await closeOffer(tx, offer.id, "cancelled");
  const [next] = await tx
    .update(dispatches)
    .set({ round: d.round + 1, firstDriverId: first?.driverId ?? null, ...(first ? { tries: first.tries } : {}), status: "offering" })
    .where(eq(dispatches.id, d.id))
    .returning();
  await offerNext(tx, next);
  return viewOf(tx, d.id);
};

/** Lets free shippers of nearby hubs be asked as well. Those who already said no are not asked again. */
export const borrowLocked = async (tx: Tx, d: DispatchRow): Promise<DispatchView> => {
  const [next] = await tx.update(dispatches).set({ borrow: true }).where(eq(dispatches.id, d.id)).returning();
  await offerNext(tx, next);
  return viewOf(tx, d.id);
};

/** One pass over a dispatch; returns an offer a sample driver should now accept. */
const tickOne = (id: string): Promise<OfferRow | null> =>
  getDb().transaction(async (tx) => {
    const [d] = await tx
      .select()
      .from(dispatches)
      .where(and(eq(dispatches.id, id), inArray(dispatches.status, ["offering", "waiting"])))
      .for("update", { skipLocked: true });
    if (!d) return null;
    const offer = await openOfferOf(tx, id);
    if ((await activeCount(tx, id)) === 0) {
      if (offer) await closeOffer(tx, offer.id, "cancelled");
      await tx.update(dispatches).set({ status: "cancelled", closedAt: now() }).where(eq(dispatches.id, id));
      await addLog(tx, { type: "dispatch_cancelled", hubId: d.hubId, driverId: offer?.driverId, dispatchId: id });
      return null;
    }
    if (offer && offer.expiresAt > now()) {
      const [driver] = await tx.select({ auto: shippers.autoAccept }).from(shippers).where(eq(shippers.userId, offer.driverId));
      return driver?.auto && now().getTime() - offer.createdAt.getTime() >= dispatchConfig().autoAcceptMs ? offer : null;
    }
    if (offer) {
      await closeOffer(tx, offer.id, "expired");
      await addLog(tx, { type: "offer_expired", hubId: d.hubId, driverId: offer.driverId, dispatchId: id });
    }
    await offerNext(tx, d);
    if (offer) await lenderAnswered(tx, d);
    return null;
  });

/**
 * Dispatches with something to do now, offers that ran out first. Those waiting
 * for a free driver are left out unless asked for: nothing changes for them
 * until a driver does.
 */
export const dueDispatches = async (includeWaiting: boolean): Promise<string[]> => {
  const at = now();
  const auto = new Date(at.getTime() - dispatchConfig().autoAcceptMs);
  const { rows } = await getDb().execute<{ id: string }>(sql`
    SELECT d.id FROM dispatches d
    LEFT JOIN dispatch_offers o ON o.dispatch_id = d.id AND o.status = 'open'
    LEFT JOIN shippers s ON s.user_id = o.driver_id
    WHERE d.status IN ('offering', 'waiting') AND (
      (o.id IS NULL AND (d.status = 'offering' OR ${includeWaiting}))
      OR o.expires_at <= ${at.toISOString()}::timestamptz
      OR (s.auto_accept AND o.created_at <= ${auto.toISOString()}::timestamptz)
      OR NOT EXISTS (SELECT 1 FROM dispatch_items i WHERE i.dispatch_id = d.id AND i.active))
    ORDER BY o.expires_at NULLS LAST, d.created_at, d.id`);
  return rows.map((r) => r.id);
};

/** Moves dispatches on. One failing dispatch does not hold up the others. */
export const tickDispatches = async (includeWaiting = true): Promise<void> => {
  for (const id of await dueDispatches(includeWaiting)) {
    try {
      const auto = await tickOne(id);
      if (auto) await acceptOffer(auto.id, auto.driverId);
    } catch (err) {
      if (!(err instanceof ScanError)) console.error(`[tracking] dispatch ${id} could not move on:`, (err as Error).message);
    }
  }
};

const WAKE_MS = 3_000;
const WAITING_EVERY = 30;

/** Runs the loop until stopped; a slow pass delays the next one instead of overlapping it. */
export const startDispatchLoop = (everyMs = 1000): (() => Promise<void>) => {
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<void> = Promise.resolve();
  let pass = 0;
  const loop = () => {
    // Those waiting get a look soon after any change, and now and then regardless.
    const slow = pass++ % WAITING_EVERY === 0;
    running = tickDispatches(changedWithin(WAKE_MS) || slow)
      .then(() => (slow ? bookUnanswered() : 0))
      .catch((err) => console.error("[tracking] dispatch loop failed:", (err as Error).message))
      .then(() => {
        if (!stopped) timer = setTimeout(loop, everyMs);
      });
  };
  loop();
  return async () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    await running;
  };
};
