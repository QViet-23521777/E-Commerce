import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "../db/client";
import { chatMessages, chatThreads, hubStaff, hubs, shipments, shippers } from "../db/schema";
import { ScanError, now } from "../services/shipments";
import { goodsOf, type Goods } from "../lookup/goods";
import { heldLegs } from "./drivers";
import { pushChange, staffOf, type Db, type Tx } from "./log";
import { profileOf } from "./views";

// Written messages between a driver and a hub, another driver, or the buyer of
// a parcel the driver is bringing. A thread belongs to its two ends, so a
// driver who changes hubs keeps the old one and the new hub never reads it.
// Browsers are told only that something changed; no text travels in events.

const MAX_TEXT = 500;
const PER_MINUTE = 20;
const SHOWN = 200;
const THREADS = 100;

type Thread = typeof chatThreads.$inferSelect;
/** The driver who owns the thread, or whoever is at its other end. */
type Side = "driver" | "other";

export type ChatMessage = {
  id: string;
  text: string;
  at: string;
  /** Written by this end; a hub's staff share one. */
  mine: boolean;
  /** The hub worker's name, or the driver's code. */
  sender: string | null;
};
export type ChatThreadView = {
  id: string;
  with: "hub" | "driver" | "buyer";
  hubCode: string | null;
  /** The hub's name, the driver's code, or the order. */
  title: string;
  /** This hub's own driver. */
  ownDriver: boolean;
  unread: number;
  last: { text: string; at: string; mine: boolean } | null;
};
type Opened = ChatThreadView & { canSend: boolean; messages: ChatMessage[] };

const NOT_FOUND = "Không tìm thấy hội thoại";
const NO_DRIVER = "Không tìm thấy người chở có mã số này";

const hubOfStaff = async (userId: string): Promise<string> => {
  const [row] = await getDb().select({ hubId: hubStaff.hubId }).from(hubStaff).where(eq(hubStaff.userId, userId));
  if (!row) throw new ScanError(403, "Bạn không phải nhân viên của kho nào");
  return row.hubId;
};
const requireDriver = async (userId: string): Promise<void> => {
  const [row] = await getDb().select({ id: shippers.userId }).from(shippers).where(eq(shippers.userId, userId));
  if (!row) throw new ScanError(403, "Bạn không còn là shipper của kho");
};

/** The person asking, once we know they may: hub staff act for their hub. */
export type Viewer = { userId: string; hubId: string | null };
export const hubViewer = async (userId: string): Promise<Viewer> => ({ userId, hubId: await hubOfStaff(userId) });
export const driverViewer = async (userId: string): Promise<Viewer> => {
  await requireDriver(userId);
  return { userId, hubId: null };
};

const scopeOf = (v: Viewer): SQL =>
  v.hubId ? eq(chatThreads.hubId, v.hubId) : or(eq(chatThreads.driverId, v.userId), eq(chatThreads.peerDriverId, v.userId))!;
const sideOf = (v: Viewer, t: Pick<Thread, "driverId">): Side => (!v.hubId && t.driverId === v.userId ? "driver" : "other");

const views = async (v: Viewer, where: SQL): Promise<ChatThreadView[]> => {
  const { rows } = await getDb().execute<{
    id: string;
    driver_id: string;
    hub_code: string | null;
    hub_name: string | null;
    order_id: string | null;
    driver_code: string | null;
    driver_hub: string | null;
    peer_code: string | null;
    text: string | null;
    at: string | null;
    from_driver: boolean | null;
    unread: number;
  }>(sql`
    SELECT ${chatThreads.id}, ${chatThreads.driverId}, h.code AS hub_code, h.name AS hub_name, s.order_id,
      d.code AS driver_code, d.hub_id AS driver_hub, p.code AS peer_code, m.text, m.created_at AS at, m.from_driver,
      (SELECT count(*)::int FROM chat_messages u WHERE u.thread_id = ${chatThreads.id}
        AND u.from_driver = (NOT mine.driver)
        AND u.id > coalesce(CASE WHEN mine.driver THEN ${chatThreads.driverReadId} ELSE ${chatThreads.otherReadId} END, '00000000-0000-0000-0000-000000000000')) AS unread
    FROM ${chatThreads}
    CROSS JOIN LATERAL (SELECT ${v.hubId === null}::boolean AND ${chatThreads.driverId} = ${v.userId} AS driver) mine
    LEFT JOIN LATERAL (SELECT * FROM chat_messages WHERE thread_id = ${chatThreads.id} ORDER BY id DESC LIMIT 1) m ON true
    LEFT JOIN hubs h ON h.id = ${chatThreads.hubId}
    LEFT JOIN shipments s ON s.id = ${chatThreads.shipmentId}
    LEFT JOIN shippers d ON d.user_id = ${chatThreads.driverId}
    LEFT JOIN shippers p ON p.user_id = ${chatThreads.peerDriverId}
    WHERE ${where} ORDER BY m.id DESC NULLS LAST LIMIT ${THREADS}`);
  return rows.map((r) => {
    const asDriver = sideOf(v, { driverId: r.driver_id }) === "driver";
    const other = v.hubId ? "driver" : r.order_id ? "buyer" : r.hub_code ? "hub" : "driver";
    return {
      id: r.id,
      with: other,
      hubCode: v.hubId ? null : r.hub_code,
      title: other === "buyer" ? r.order_id! : other === "hub" ? r.hub_name! : ((asDriver ? r.peer_code : r.driver_code) ?? "?"),
      ownDriver: v.hubId !== null && r.driver_hub === v.hubId,
      unread: r.unread,
      last: r.text === null ? null : { text: r.text, at: new Date(r.at!).toISOString(), mine: r.from_driver === asDriver },
    };
  });
};

const started = sql`EXISTS (SELECT 1 FROM chat_messages x WHERE x.thread_id = ${chatThreads.id})`;
export const listThreads = (v: Viewer): Promise<ChatThreadView[]> => views(v, and(scopeOf(v), started)!);

/** What is in the parcels a driver talks about or may: written to before, or going to a buyer now. */
export const chatGoods = async (v: Viewer, threads: ChatThreadView[]): Promise<Record<string, Goods[]>> => {
  const held = (await heldLegs(getDb(), [v.userId])).filter((h) => h.leg.mode === "last_mile").map((h) => h.shipment.orderId);
  return goodsOf([...held, ...threads.filter((t) => t.with === "buyer").map((t) => t.title)]);
};

/** Every hub, for a driver to pick from. */
export const chatHubs = () => getDb().select({ code: hubs.code, name: hubs.name }).from(hubs).orderBy(asc(hubs.name));

const threadOf = async (db: Db | Tx, v: Viewer, id: string): Promise<Thread> => {
  const [t] = await db.select().from(chatThreads).where(and(eq(chatThreads.id, id), scopeOf(v)));
  if (!t) throw new ScanError(404, NOT_FOUND);
  return t;
};

/** The driver bringing this parcel to its buyer, from accepting it until it is done. */
const holderOf = async (db: Db | Tx, shipmentId: string, carrierIds: string[]): Promise<string | null> =>
  (await heldLegs(db, carrierIds)).find((h) => h.shipment.id === shipmentId && h.leg.mode === "last_mile")?.leg.carrierId ?? null;

const canSend = async (db: Db | Tx, t: Thread): Promise<boolean> => {
  if (t.shipmentId) return (await holderOf(db, t.shipmentId, [t.driverId])) !== null;
  const ids = [t.driverId, ...(t.peerDriverId ? [t.peerDriverId] : [])];
  return (await db.select({ id: shippers.userId }).from(shippers).where(inArray(shippers.userId, ids))).length === ids.length;
};

const newest = (db: Db | Tx, threadIds: string[]) =>
  db.select().from(chatMessages).where(inArray(chatMessages.threadId, threadIds)).orderBy(desc(chatMessages.id)).limit(SHOWN);

export const readThread = async (v: Viewer, id: string): Promise<Opened> => {
  const db = getDb();
  const t = await threadOf(db, v, id);
  const [view] = await views(v, eq(chatThreads.id, id));
  const asDriver = sideOf(v, t) === "driver";
  const found = (await newest(db, [id])).reverse();
  const names = new Map<string, string | null>();
  if (t.hubId) for (const s of new Set(found.filter((m) => !m.fromDriver).map((m) => m.senderId))) names.set(s, (await profileOf(s))?.name ?? null);
  return {
    ...view,
    canSend: await canSend(db, t),
    messages: found.map((m) => ({
      id: m.id,
      text: m.text,
      at: m.createdAt.toISOString(),
      mine: m.fromDriver === asDriver,
      sender: names.get(m.senderId) ?? null,
    })),
  };
};

type Ends = Pick<Thread, "driverId"> & Partial<Pick<Thread, "hubId" | "peerDriverId" | "shipmentId">>;
const findOrOpen = async (db: Db | Tx, e: Ends): Promise<Thread> => {
  await db.insert(chatThreads).values(e).onConflictDoNothing();
  const same = [
    eq(chatThreads.driverId, e.driverId),
    e.hubId ? eq(chatThreads.hubId, e.hubId) : isNull(chatThreads.hubId),
    e.peerDriverId ? eq(chatThreads.peerDriverId, e.peerDriverId) : isNull(chatThreads.peerDriverId),
    e.shipmentId ? eq(chatThreads.shipmentId, e.shipmentId) : isNull(chatThreads.shipmentId),
  ];
  return (await db.select().from(chatThreads).where(and(...same)))[0];
};

const driverByCode = async (code: string): Promise<string> => {
  const [d] = await getDb().select({ id: shippers.userId }).from(shippers).where(eq(shippers.code, code.trim().toUpperCase()));
  if (!d) throw new ScanError(404, NO_DRIVER);
  return d.id;
};

/** Opens a thread with exactly one of: a hub or an order (drivers only), or a driver by code. */
export const openThread = async (v: Viewer, to: { hubCode?: string; driverCode?: string; orderId?: string }): Promise<Opened> => {
  const db = getDb();
  let ends: Ends | null = null;
  if (to.driverCode !== undefined) {
    const other = await driverByCode(to.driverCode);
    if (other === v.userId) throw new ScanError(400, "Không thể tự nhắn tin cho chính mình");
    // One thread for two drivers, whoever writes first.
    const [a, b] = [v.userId, other].sort();
    ends = v.hubId ? { driverId: other, hubId: v.hubId } : { driverId: a, peerDriverId: b };
  } else if (!v.hubId && to.hubCode !== undefined) {
    const [hub] = await db.select({ id: hubs.id }).from(hubs).where(eq(hubs.code, to.hubCode));
    if (!hub) throw new ScanError(404, "Không tìm thấy kho");
    ends = { driverId: v.userId, hubId: hub.id };
  } else if (!v.hubId && to.orderId !== undefined) {
    const [s] = await db.select({ id: shipments.id }).from(shipments).where(eq(shipments.orderId, to.orderId));
    if (!s || !(await holderOf(db, s.id, [v.userId]))) throw new ScanError(403, "Bạn chỉ nhắn được cho khách của đơn bạn đang giao");
    ends = { driverId: v.userId, shipmentId: s.id };
  }
  if (!ends) throw new ScanError(400, "Dữ liệu gửi lên không hợp lệ");
  return readThread(v, (await findOrOpen(db, ends)).id);
};

const cleanText = (v: unknown): string => {
  const text = typeof v === "string" ? v.trim() : "";
  if (!text || text.length > MAX_TEXT || text.includes("\0")) throw new ScanError(400, `Tin nhắn cần từ 1 đến ${MAX_TEXT} ký tự`);
  return text;
};

const write = async (tx: Tx, t: Thread, senderId: string, side: Side, text: string): Promise<void> => {
  // One at a time per person, so many sent at once cannot slip past the limit.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`chat:${senderId}`}, 0))`);
  const recent = await tx
    .select({ id: chatMessages.id })
    .from(chatMessages)
    .where(and(eq(chatMessages.senderId, senderId), gt(chatMessages.createdAt, new Date(now().getTime() - 60_000))))
    .limit(PER_MINUTE);
  if (recent.length >= PER_MINUTE) throw new ScanError(429, "Bạn nhắn nhanh quá, hãy đợi một phút");
  await tx.insert(chatMessages).values({ threadId: t.id, senderId, fromDriver: side === "driver", text, createdAt: now() });
  await tell(tx, t);
};

/** Both ends look again, the writer's other tabs included. */
const tell = async (tx: Tx, t: Thread): Promise<void> => {
  const people: (string | null)[] = [t.driverId, t.peerDriverId, ...(t.hubId ? await staffOf(tx, [t.hubId]) : [])];
  if (t.shipmentId) {
    const [s] = await tx.select({ buyerId: shipments.buyerId }).from(shipments).where(eq(shipments.id, t.shipmentId));
    people.push(s.buyerId);
  }
  await pushChange(tx, "chat", null, people, t.id);
};

export const sendMessage = async (v: Viewer, id: string, body: unknown): Promise<Opened> => {
  const text = cleanText(body);
  await getDb().transaction(async (tx) => {
    const t = await threadOf(tx, v, id);
    if (!(await canSend(tx, t))) {
      throw new ScanError(409, t.shipmentId ? "Bạn không còn giao đơn này nên không nhắn thêm được" : "Người này không còn là người chở của kho nào");
    }
    await write(tx, t, v.userId, sideOf(v, t), text);
  });
  return readThread(v, id);
};

/** Marks everything up to this message as read; an older mark never comes back. */
const mark = async (tx: Db | Tx, threadIds: string[], side: Side, upTo: string): Promise<void> => {
  const col = side === "driver" ? chatThreads.driverReadId : chatThreads.otherReadId;
  await tx
    .update(chatThreads)
    .set(side === "driver" ? { driverReadId: upTo } : { otherReadId: upTo })
    .where(and(inArray(chatThreads.id, threadIds), or(isNull(col), lt(col, upTo))));
};
const messageIn = async (threadIds: string[], id: string): Promise<void> => {
  const [m] = threadIds.length
    ? await getDb().select({ id: chatMessages.id }).from(chatMessages).where(and(eq(chatMessages.id, id), inArray(chatMessages.threadId, threadIds)))
    : [];
  if (!m) throw new ScanError(404, NOT_FOUND);
};
export const markRead = async (v: Viewer, id: string, upTo: string): Promise<void> => {
  const t = await threadOf(getDb(), v, id);
  await messageIn([id], upTo);
  await mark(getDb(), [id], sideOf(v, t), upTo);
};

// The buyer, on the page of their own order. They see one conversation even
// when the parcel changed hands; each driver sees only their own part.

export type OrderChat = {
  /** Who is bringing it now. */
  driverCode: string | null;
  canSend: boolean;
  unread: number;
  messages: ChatMessage[];
};

const ownShipment = async (db: Db | Tx, buyerId: string, orderId: string) => {
  const [s] = await db.select({ id: shipments.id }).from(shipments).where(and(eq(shipments.orderId, orderId), eq(shipments.buyerId, buyerId)));
  if (!s) throw new ScanError(404, "Không tìm thấy thông tin vận chuyển");
  return s;
};
const carriersOf = async (db: Db | Tx, shipmentId: string): Promise<string[]> =>
  (await db.execute<{ id: string }>(sql`SELECT carrier_id AS id FROM shipment_legs WHERE shipment_id = ${shipmentId} AND mode = 'last_mile' AND carrier_id IS NOT NULL`)).rows.map((r) => r.id);

export const orderChat = async (buyerId: string, orderId: string): Promise<OrderChat> => {
  const db = getDb();
  const s = await ownShipment(db, buyerId, orderId);
  const holder = await holderOf(db, s.id, await carriersOf(db, s.id));
  const threads = await db.select().from(chatThreads).where(eq(chatThreads.shipmentId, s.id));
  const drivers = [...new Set([...threads.map((t) => t.driverId), ...(holder ? [holder] : [])])];
  const codes = new Map(
    drivers.length ? (await db.select({ id: shippers.userId, code: shippers.code }).from(shippers).where(inArray(shippers.userId, drivers))).map((d) => [d.id, d.code]) : [],
  );
  const byId = new Map(threads.map((t) => [t.id, t]));
  const found = threads.length ? (await newest(db, [...byId.keys()])).reverse() : [];
  return {
    driverCode: holder ? (codes.get(holder) ?? null) : null,
    canSend: holder !== null,
    unread: found.filter((m) => m.fromDriver && m.id > (byId.get(m.threadId)!.otherReadId ?? "")).length,
    messages: found.map((m) => ({
      id: m.id,
      text: m.text,
      at: m.createdAt.toISOString(),
      mine: !m.fromDriver,
      sender: m.fromDriver ? (codes.get(m.senderId) ?? null) : null,
    })),
  };
};

export const sendOrderMessage = async (buyerId: string, orderId: string, body: unknown): Promise<OrderChat> => {
  const text = cleanText(body);
  await getDb().transaction(async (tx) => {
    const s = await ownShipment(tx, buyerId, orderId);
    const holder = await holderOf(tx, s.id, await carriersOf(tx, s.id));
    if (!holder) throw new ScanError(409, "Đơn này hiện chưa có người giao để nhắn");
    await write(tx, await findOrOpen(tx, { driverId: holder, shipmentId: s.id }), buyerId, "other", text);
  });
  return orderChat(buyerId, orderId);
};

export const markOrderRead = async (buyerId: string, orderId: string, upTo: string): Promise<void> => {
  const db = getDb();
  const s = await ownShipment(db, buyerId, orderId);
  const ids = (await db.select({ id: chatThreads.id }).from(chatThreads).where(eq(chatThreads.shipmentId, s.id))).map((t) => t.id);
  await messageIn(ids, upTo);
  await mark(db, ids, "other", upTo);
};
