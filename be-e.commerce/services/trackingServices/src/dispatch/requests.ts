import { and, desc, eq, gt, inArray, ne } from "drizzle-orm";
import { getDb } from "../db/client";
import { REQUEST_STATUSES, changeRequests, hubs, shippers } from "../db/schema";
import { ScanError, now } from "../services/shipments";
import { MAX_CAPACITY } from "./config";
import { areasFor } from "./areas";
import { DriverRow, checkDriverChange, closeOffersOf, heldCounts, lockDriver } from "./drivers";
import { Db, Tx, addLog } from "./log";
import type { DriverKind } from "./rules";
import { hubStaffing, lackOf, roomOf, type Lack } from "./staffing";
import { profileOf } from "./views";

// What a driver may only ask for: their kind, capacity and hub decide which
// loads they are offered, so an admin has the last word.

const MIN_REASON = 20;
const MAX_REASON = 500;
const PER_WINDOW = 2;
const WINDOW_MS = 30 * 86_400_000;

type RequestRow = typeof changeRequests.$inferSelect;
type RequestStatus = (typeof REQUEST_STATUSES)[number];
type RequestType = RequestRow["type"];
type HubAfter = { shippers: number; lacks: Lack; noShipper: boolean };

export type RequestView = {
  id: string;
  driverId: string;
  driverCode: string;
  name: string | null;
  hubName: string | null;
  type: RequestType;
  /** Hub names for a move. */
  from: string;
  to: string;
  reason: string;
  status: RequestStatus;
  decisionNote: string | null;
  createdAt: string;
  /** Both hubs once this driver has moved; only for a move still to decide. */
  impact: { from: HubAfter; to: HubAfter } | null;
};

const NOT_FOUND = "Không tìm thấy yêu cầu";
const DECIDED = "Yêu cầu này đã được xử lý";

export const isRequestStatus = (v: unknown): v is RequestStatus =>
  typeof v === "string" && (REQUEST_STATUSES as readonly string[]).includes(v);

const hubsByCode = async (db: Db | Tx, codes: string[]) =>
  codes.length === 0 ? [] : db.select({ id: hubs.id, code: hubs.code, name: hubs.name }).from(hubs).where(inArray(hubs.code, codes));

/** How many shippers each hub has, and whether that is enough, with this driver counted at the new one. */
const impactOf = async (driver: DriverRow, toHubId: string): Promise<RequestView["impact"]> => {
  const db = getDb();
  const both = await hubStaffing(db, [driver.hubId, toHubId]);
  const room = roomOf(driver, (await heldCounts(db, [driver.userId])).get(driver.userId) ?? 0);
  const after = (hubId: string, sign: 1 | -1): HubAfter => {
    const s = both.find((b) => b.hubId === hubId)!;
    const count = s.shippers + (driver.kind === "shipper" ? sign : 0);
    return {
      shippers: count,
      noShipper: s.delivers && count === 0,
      lacks: lackOf({ ...s, shipperRoom: s.shipperRoom + sign * room.shipperRoom, truckRoom: s.truckRoom + sign * room.truckRoom }),
    };
  };
  return { from: after(driver.hubId, -1), to: after(toHubId, 1) };
};

export const listRequests = async (o: { id?: string; driverId?: string; status?: RequestStatus }): Promise<RequestView[]> => {
  const found = await getDb()
    .select({ r: changeRequests, driver: shippers, hubName: hubs.name })
    .from(changeRequests)
    .leftJoin(shippers, eq(shippers.userId, changeRequests.driverId))
    .leftJoin(hubs, eq(hubs.id, shippers.hubId))
    .where(
      and(
        o.id ? eq(changeRequests.id, o.id) : undefined,
        o.driverId ? eq(changeRequests.driverId, o.driverId) : undefined,
        o.status ? eq(changeRequests.status, o.status) : undefined,
      ),
    )
    .orderBy(desc(changeRequests.createdAt), desc(changeRequests.id))
    .limit(100);
  const named = await hubsByCode(getDb(), found.flatMap(({ r }) => (r.type === "hub" ? [r.fromValue, r.toValue] : [])));
  const shown = (r: RequestRow, value: string) => (r.type === "hub" ? (named.find((h) => h.code === value)?.name ?? value) : value);
  return Promise.all(
    found.map(async ({ r, driver, hubName }) => ({
      id: r.id,
      driverId: r.driverId,
      driverCode: driver?.code ?? "",
      name: (await profileOf(r.driverId))?.name ?? null,
      hubName,
      type: r.type,
      from: shown(r, r.fromValue),
      to: shown(r, r.toValue),
      reason: r.reason,
      status: r.status,
      decisionNote: r.decisionNote,
      createdAt: r.createdAt.toISOString(),
      impact:
        r.type === "hub" && r.status === "pending" && driver
          ? await impactOf(driver, named.find((h) => h.code === r.toValue)!.id)
          : null,
    })),
  );
};

const oneRequest = async (id: string): Promise<RequestView> => (await listRequests({ id }))[0];

const wanted = (type: unknown, value: unknown): { type: RequestType; value: string } => {
  if (type === "kind" && (value === "shipper" || value === "truck")) return { type, value };
  if (type === "capacity" && Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_CAPACITY) {
    return { type, value: String(value) };
  }
  if (type === "hub" && typeof value === "string" && value.length <= 20) return { type, value };
  throw new ScanError(400, `Hãy chọn loại người chở, hoặc sức chở từ 1 đến ${MAX_CAPACITY} kiện`);
};

export const createRequest = async (
  driverId: string,
  r: { type: unknown; value: unknown; reason: unknown },
): Promise<RequestView> => {
  const { type, value } = wanted(r.type, r.value);
  const reason = typeof r.reason === "string" ? r.reason.trim() : "";
  if (reason.length < MIN_REASON || reason.length > MAX_REASON || reason.includes("\0")) {
    throw new ScanError(400, `Lý do cần từ ${MIN_REASON} đến ${MAX_REASON} ký tự`);
  }
  // The driver's lock makes two requests sent at once wait for each other.
  const id = await lockDriver(driverId, async (tx, driver) => {
    const [home] = await tx.select({ code: hubs.code, name: hubs.name }).from(hubs).where(eq(hubs.id, driver.hubId));
    const current = { kind: driver.kind, capacity: String(driver.capacity), hub: home.code }[type];
    if (current === value) throw new ScanError(400, "Giá trị này giống hiện tại");
    const to = type === "hub" ? await checkMove(tx, driver, value) : null;
    const recent = await tx
      .select({ status: changeRequests.status })
      .from(changeRequests)
      .where(
        and(
          eq(changeRequests.driverId, driverId),
          ne(changeRequests.status, "withdrawn"),
          // Moves are counted apart from changes to the driver.
          (type === "hub" ? eq : ne)(changeRequests.type, "hub"),
          gt(changeRequests.createdAt, new Date(now().getTime() - WINDOW_MS)),
        ),
      );
    const [pending] = await tx
      .select({ id: changeRequests.id })
      .from(changeRequests)
      .where(and(eq(changeRequests.driverId, driverId), eq(changeRequests.status, "pending")));
    if (pending) throw new ScanError(409, "Bạn đang có một yêu cầu chờ duyệt");
    if (recent.length >= PER_WINDOW) throw new ScanError(429, `Bạn chỉ được gửi ${PER_WINDOW} yêu cầu mỗi 30 ngày`);
    const [row] = await tx
      .insert(changeRequests)
      .values({ driverId, type, fromValue: current, toValue: value, reason, createdAt: now() })
      .returning();
    await addLog(tx, { type: "request_created", hubId: driver.hubId, driverId, data: to ? { type, from: home.name, to: to.name } : { type, from: current, to: value } });
    return row.id;
  });
  return oneRequest(id);
};

/** Refuses a move that would leave a parcel behind; the new hub otherwise. */
const checkMove = async (tx: Tx, driver: DriverRow, hubCode: string): Promise<{ id: string; name: string }> => {
  const { options, held } = await areasFor(tx, driver);
  if (!options.some((o) => o.code === hubCode)) {
    throw new ScanError(409, held > 0 ? `Còn ${held} kiện chưa giao xong nên chưa chuyển sang kho này được` : "Không chuyển sang kho này được");
  }
  return (await hubsByCode(tx, [hubCode]))[0];
};

/** What the history says about a request; a hub goes by its name there. */
const logData = async (tx: Tx, r: RequestRow) => {
  const named = r.type === "hub" ? await hubsByCode(tx, [r.fromValue, r.toValue]) : [];
  const shown = (value: string) => named.find((h) => h.code === value)?.name ?? value;
  return { type: r.type, from: shown(r.fromValue), to: shown(r.toValue) };
};

/** The request, locked and still undecided. */
const lockPending = async (tx: Tx, id: string): Promise<RequestRow> => {
  const [r] = await tx.select().from(changeRequests).where(eq(changeRequests.id, id)).for("update");
  if (!r) throw new ScanError(404, NOT_FOUND);
  if (r.status !== "pending") throw new ScanError(409, DECIDED);
  return r;
};

export const withdrawRequest = async (driverId: string, id: string): Promise<void> =>
  getDb().transaction(async (tx) => {
    const [own] = await tx
      .select({ id: changeRequests.id })
      .from(changeRequests)
      .where(and(eq(changeRequests.id, id), eq(changeRequests.driverId, driverId)));
    if (!own) throw new ScanError(404, NOT_FOUND);
    await lockPending(tx, id);
    await tx.update(changeRequests).set({ status: "withdrawn", decidedAt: now() }).where(eq(changeRequests.id, id));
  });

const approve = async (tx: Tx, driver: DriverRow, adminId: string, id: string): Promise<void> => {
  const r = await lockPending(tx, id);
  const to = r.type === "hub" ? await checkMove(tx, driver, r.toValue) : null;
  const change = to ? { hubId: to.id } : r.type === "kind" ? { kind: r.toValue as DriverKind } : { capacity: Number(r.toValue) };
  if (!to) await checkDriverChange(tx, driver, change);
  // An open offer was made to the driver as they were; let the hub ask again.
  await closeOffersOf(tx, driver.userId);
  await tx.update(shippers).set(change).where(eq(shippers.userId, driver.userId));
  await tx
    .update(changeRequests)
    .set({ status: "approved", decidedBy: adminId, decidedAt: now() })
    .where(eq(changeRequests.id, id));
  await addLog(tx, {
    type: "request_approved",
    hubId: driver.hubId,
    driverId: driver.userId,
    data: await logData(tx, r),
  });
  // The hub they join reads it in its own history.
  if (to) await addLog(tx, { type: "driver_assigned", hubId: to.id, driverId: driver.userId, data: { hub: r.toValue } });
};

export const decideRequest = async (adminId: string, id: string, ok: boolean, note?: string): Promise<RequestView> => {
  const text = note?.trim() ?? "";
  if (!ok && (!text || text.length > MAX_REASON || text.includes("\0"))) {
    throw new ScanError(400, "Hãy ghi lý do từ chối");
  }
  const [ref] = await getDb()
    .select({ driverId: changeRequests.driverId })
    .from(changeRequests)
    .where(eq(changeRequests.id, id));
  if (!ref) throw new ScanError(404, NOT_FOUND);

  if (ok) {
    const [driver] = await getDb().select({ id: shippers.userId }).from(shippers).where(eq(shippers.userId, ref.driverId));
    if (!driver) throw new ScanError(409, "Người này không còn là người chở của kho nào");
    await lockDriver(ref.driverId, (tx, row) => approve(tx, row, adminId, id));
  } else {
    await getDb().transaction(async (tx) => {
      const r = await lockPending(tx, id);
      await tx
        .update(changeRequests)
        .set({ status: "rejected", decidedBy: adminId, decisionNote: text, decidedAt: now() })
        .where(eq(changeRequests.id, id));
      const [driver] = await tx.select({ hubId: shippers.hubId }).from(shippers).where(eq(shippers.userId, r.driverId));
      if (!driver) return;
      await addLog(tx, {
        type: "request_rejected",
        hubId: driver.hubId,
        driverId: r.driverId,
        data: { ...(await logData(tx, r)), note: text },
      });
    });
  }
  return oneRequest(id);
};
