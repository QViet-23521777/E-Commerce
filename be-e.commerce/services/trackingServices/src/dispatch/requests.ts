import { and, desc, eq, gt, ne } from "drizzle-orm";
import { getDb } from "../db/client";
import { REQUEST_STATUSES, changeRequests, hubs, shippers } from "../db/schema";
import { ScanError, now } from "../services/shipments";
import { MAX_CAPACITY } from "./config";
import { DriverRow, checkDriverChange, closeOffersOf, lockDriver } from "./drivers";
import { Tx, addLog } from "./log";
import type { DriverKind } from "./rules";
import { profileOf } from "./views";

// What a driver may only ask for: their kind and capacity decide which loads
// they are offered, so an admin has the last word.

const MIN_REASON = 20;
const MAX_REASON = 500;
const PER_WINDOW = 2;
const WINDOW_MS = 30 * 86_400_000;

type RequestRow = typeof changeRequests.$inferSelect;
type RequestStatus = (typeof REQUEST_STATUSES)[number];

export type RequestView = {
  id: string;
  driverId: string;
  driverCode: string;
  name: string | null;
  hubName: string | null;
  type: "kind" | "capacity";
  from: string;
  to: string;
  reason: string;
  status: RequestStatus;
  decisionNote: string | null;
  createdAt: string;
};

const NOT_FOUND = "Không tìm thấy yêu cầu";
const DECIDED = "Yêu cầu này đã được xử lý";

export const isRequestStatus = (v: unknown): v is RequestStatus =>
  typeof v === "string" && (REQUEST_STATUSES as readonly string[]).includes(v);

export const listRequests = async (o: { id?: string; driverId?: string; status?: RequestStatus }): Promise<RequestView[]> => {
  const found = await getDb()
    .select({ r: changeRequests, code: shippers.code, hubName: hubs.name })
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
  return Promise.all(
    found.map(async ({ r, code, hubName }) => ({
      id: r.id,
      driverId: r.driverId,
      driverCode: code ?? "",
      name: (await profileOf(r.driverId))?.name ?? null,
      hubName,
      type: r.type,
      from: r.fromValue,
      to: r.toValue,
      reason: r.reason,
      status: r.status,
      decisionNote: r.decisionNote,
      createdAt: r.createdAt.toISOString(),
    })),
  );
};

const oneRequest = async (id: string): Promise<RequestView> => (await listRequests({ id }))[0];

const wanted = (type: unknown, value: unknown): { type: "kind" | "capacity"; value: string } => {
  if (type === "kind" && (value === "shipper" || value === "truck")) return { type, value };
  if (type === "capacity" && Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_CAPACITY) {
    return { type, value: String(value) };
  }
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
    const current = type === "kind" ? driver.kind : String(driver.capacity);
    if (current === value) throw new ScanError(400, "Giá trị này giống hiện tại");
    const recent = await tx
      .select({ status: changeRequests.status })
      .from(changeRequests)
      .where(
        and(
          eq(changeRequests.driverId, driverId),
          ne(changeRequests.status, "withdrawn"),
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
    await addLog(tx, { type: "request_created", hubId: driver.hubId, driverId, data: { type, from: current, to: value } });
    return row.id;
  });
  return oneRequest(id);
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
  const change =
    r.type === "kind" ? { kind: r.toValue as DriverKind } : { capacity: Number(r.toValue) };
  await checkDriverChange(tx, driver, change);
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
    data: { type: r.type, from: r.fromValue, to: r.toValue },
  });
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
        data: { type: r.type, from: r.fromValue, to: r.toValue, note: text },
      });
    });
  }
  return oneRequest(id);
};
