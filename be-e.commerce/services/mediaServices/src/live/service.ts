import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { liveMessages, liveSessions, LiveEndReason, LiveSessionRow, LiveStatus, PinnedProduct } from "../db/schema";
import { publishLiveEvent, LiveEvent } from "./events";
import { closeRoom, liveConfig, LivekitNotConfigured, publisherToken, roomName, viewerToken } from "./livekit";
import { getHostKeys } from "./hostKeys";
import { getViewerCount } from "./store";
import { resolvePinnedProduct } from "./inventory";
import { getPromotionClient, getVoucherDeactivator, PromotionHttpError } from "./promotion";
import type { Result } from "../calls/service";

export type SessionView = {
  id: string;
  sellerId: string;
  sellerName: string;
  title: string;
  status: LiveStatus;
  pinnedProduct: PinnedProduct | null;
  voucherCode: string | null;
  viewers: number;
  peakViewers: number;
  startedAt: string | null;
  endedAt: string | null;
};

type Err = Extract<Result<never>, { ok: false }>;
type Status = Err["status"];
const err = (status: Status, message: string): Result<never> => ({ ok: false, status, message });
const ok = <T>(value: T): Result<T> => ({ ok: true, value });

const UNCONFIGURED = LivekitNotConfigured.MESSAGE;
const ENDED = "Buổi live đã kết thúc";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TITLE_MAX = 120;
const NAME_MAX = 80;
const LIST_MAX = 50;

async function viewersOf(r: LiveSessionRow): Promise<number> {
  if (r.status !== "live") return 0;
  try {
    return await getViewerCount().get(r.id);
  } catch {
    return 0;
  }
}

async function toView(r: LiveSessionRow): Promise<SessionView> {
  return {
    id: r.id,
    sellerId: r.sellerId,
    sellerName: r.sellerName,
    title: r.title,
    status: r.status as LiveStatus,
    pinnedProduct: r.pinnedProduct ?? null,
    voucherCode: r.voucherCode,
    viewers: await viewersOf(r),
    peakViewers: r.peakViewers,
    startedAt: r.startedAt ? r.startedAt.toISOString() : null,
    endedAt: r.endedAt ? r.endedAt.toISOString() : null,
  };
}

/** Kafka is a side effect of a committed transition: log, never fail the caller. */
async function publish(e: LiveEvent): Promise<void> {
  try {
    await publishLiveEvent(e);
  } catch (error) {
    console.error(`[media] ${e.type} publish failed:`, error instanceof Error ? error.message : error);
  }
}

async function find(id: string): Promise<LiveSessionRow | null> {
  if (!UUID_RE.test(id)) return null;
  const [row] = await getDb().select().from(liveSessions).where(eq(liveSessions.id, id)).limit(1);
  return row ?? null;
}

async function owned(sellerId: string, id: string): Promise<Result<LiveSessionRow>> {
  const row = await find(id);
  if (!row) return err(404, "Không tìm thấy buổi live");
  if (row.sellerId !== sellerId) return err(403, "Bạn không có quyền với buổi live này");
  return ok(row);
}

export async function createSession(sellerId: string, input: { title?: unknown; sellerName?: unknown }): Promise<Result<SessionView>> {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title || title.length > TITLE_MAX) return err(400, `Tiêu đề phải từ 1 đến ${TITLE_MAX} ký tự`);
  const name = (typeof input.sellerName === "string" ? input.sellerName.trim() : "").slice(0, NAME_MAX) || "Shop";
  const db = getDb();
  const [row] = await db.insert(liveSessions).values({ sellerId, sellerName: name, title }).returning();
  const [withRoom] = await db
    .update(liveSessions)
    .set({ roomName: roomName(row.id) })
    .where(eq(liveSessions.id, row.id))
    .returning();
  return ok(await toView(withRoom));
}

export async function mySessions(sellerId: string): Promise<SessionView[]> {
  const rows = await getDb()
    .select()
    .from(liveSessions)
    .where(eq(liveSessions.sellerId, sellerId))
    .orderBy(desc(liveSessions.createdAt))
    .limit(LIST_MAX);
  return Promise.all(rows.map(toView));
}

export async function listLive(): Promise<SessionView[]> {
  const rows = await getDb()
    .select()
    .from(liveSessions)
    .where(eq(liveSessions.status, "live"))
    .orderBy(desc(liveSessions.startedAt), desc(liveSessions.id))
    .limit(LIST_MAX);
  return Promise.all(rows.map(toView));
}

export async function getSession(id: string): Promise<Result<SessionView>> {
  const row = await find(id);
  return row ? ok(await toView(row)) : err(404, "Không tìm thấy buổi live");
}

/** Idempotent for the owner: scheduled -> live (event once), already live -> a fresh token only. */
export async function startSession(
  sellerId: string,
  id: string,
): Promise<Result<{ session: SessionView; token: string; url: string }>> {
  const cfg = liveConfig();
  if (!cfg) return err(503, UNCONFIGURED);
  const o = await owned(sellerId, id);
  if (!o.ok) return o;
  let row = o.value;
  if (row.status === "ended") return err(409, ENDED);
  if (row.status === "scheduled") {
    const [started] = await getDb()
      .update(liveSessions)
      .set({ status: "live", startedAt: new Date(), roomName: roomName(row.id) })
      .where(and(eq(liveSessions.id, row.id), eq(liveSessions.status, "scheduled")))
      .returning();
    if (started) {
      row = started;
      // The host has not joined the room yet; participant_joined clears this. If the host never joins, the sweep ends the session.
      // A Redis error must not fail a committed start or skip live.started; only the never-joined sweep is lost.
      try {
        await getHostKeys().markGone(row.id, Date.now());
      } catch (e) {
        console.error(`[media] host-gone seed failed for ${row.id}:`, e instanceof Error ? e.message : e);
      }
      await publish({ type: "live.started", sessionId: row.id, sellerId: row.sellerId, title: row.title });
    } else {
      // lost a race with a concurrent start or end
      const again = await find(row.id);
      if (!again || again.status === "ended") return err(409, ENDED);
      row = again;
    }
  }
  if (row.voucherCode) {
    try {
      await getPromotionClient().setActive(row.id, true);
    } catch (e) {
      // the stream matters more than the voucher; a reload of the studio retries
      console.error(`[media] voucher activation failed for ${row.id}:`, e instanceof Error ? e.message : e);
    }
  }
  const token = await publisherToken(row.id, row.sellerId, row.sellerName);
  return ok({ session: await toView(row), token, url: cfg.url });
}

/** Asks promotion to turn the voucher off and marks the session synced on success. The row is already voucher_synced=false, so the sweep retries a failure. */
async function syncVoucher(id: string): Promise<void> {
  try {
    await getVoucherDeactivator().deactivate(id);
    await getDb().update(liveSessions).set({ voucherSynced: true }).where(eq(liveSessions.id, id));
  } catch (e) {
    console.error(`[media] voucher deactivation failed for ${id}:`, e instanceof Error ? e.message : e);
  }
}

/** Idempotent: only the call that performs the live -> ended transition publishes live.ended. */
export async function endSession(id: string, reason: LiveEndReason): Promise<LiveSessionRow | null> {
  const [ended] = await getDb()
    .update(liveSessions)
    .set({ status: "ended", endedAt: new Date(), endReason: reason, voucherSynced: false })
    .where(and(eq(liveSessions.id, id), eq(liveSessions.status, "live")))
    .returning();
  if (ended) {
    await publish({ type: "live.ended", sessionId: id, reason });
    await syncVoucher(id);
    // Disconnect the host and viewers, in the background: the caller (seller's end, sweep) never waits on LiveKit.
    // room_finished means LiveKit already closed the room. closeRoom never throws.
    if (reason !== "room_finished") void closeRoom(id);
    return ended;
  }
  return find(id);
}

export async function endByOwner(sellerId: string, id: string): Promise<Result<SessionView>> {
  const o = await owned(sellerId, id);
  if (!o.ok) return o;
  const row = (await endSession(id, "host")) ?? o.value;
  if (row.status === "scheduled") {
    // never went live: close it quietly, nothing was announced
    const [closed] = await getDb()
      .update(liveSessions)
      .set({ status: "ended", endedAt: new Date(), endReason: "host" })
      .where(and(eq(liveSessions.id, id), eq(liveSessions.status, "scheduled")))
      .returning();
    return ok(await toView(closed ?? (await find(id)) ?? row));
  }
  return ok(await toView(row));
}

export async function issueViewerToken(id: string): Promise<Result<{ token: string; url: string; session: SessionView }>> {
  const cfg = liveConfig();
  if (!cfg) return err(503, UNCONFIGURED);
  const row = await find(id);
  if (!row) return err(404, "Không tìm thấy buổi live");
  if (row.status !== "live") return err(409, row.status === "ended" ? ENDED : "Buổi live chưa bắt đầu");
  const { token } = await viewerToken(row.id);
  return ok({ token, url: cfg.url, session: await toView(row) });
}

// ---- pin ----

const NOT_YOURS = "Sản phẩm không thuộc shop của bạn";

async function setPin(row: LiveSessionRow, product: PinnedProduct | null): Promise<Result<SessionView>> {
  const [updated] = await getDb()
    .update(liveSessions)
    .set({ pinnedProduct: product })
    .where(and(eq(liveSessions.id, row.id), sql`${liveSessions.status} in ('scheduled','live')`))
    .returning();
  if (!updated) return err(409, ENDED); // ended between the check and the write
  await publish({ type: "live.pinned", sessionId: row.id, product });
  return ok(await toView(updated));
}

export async function pinProduct(sellerId: string, id: string, productId: unknown): Promise<Result<SessionView>> {
  const o = await owned(sellerId, id);
  if (!o.ok) return o;
  if (o.value.status === "ended") return err(409, ENDED);
  if (typeof productId !== "string" || !productId.trim()) return err(400, NOT_YOURS);
  const product = await resolvePinnedProduct(sellerId, productId.trim());
  if (!product) return err(400, NOT_YOURS);
  return setPin(o.value, product);
}

export async function unpinProduct(sellerId: string, id: string): Promise<Result<SessionView>> {
  const o = await owned(sellerId, id);
  if (!o.ok) return o;
  if (o.value.status === "ended") return err(409, ENDED);
  return setPin(o.value, null);
}

// ---- session voucher ----

const VOUCHER_FAILED = "Không tạo được voucher";
const DUPLICATE_CODE = "Mã voucher đã tồn tại";
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Replaces the session's voucher (one per session). Active only while the session is live. */
export async function createVoucher(sellerId: string, id: string, input: Record<string, unknown>): Promise<Result<SessionView>> {
  const o = await owned(sellerId, id);
  if (!o.ok) return o;
  if (o.value.status === "ended") return err(409, ENDED);
  const discountValue = num(input.discountValue);
  if ((input.discountType !== "fixed" && input.discountType !== "percentage") || !discountValue || discountValue <= 0) {
    return err(400, "Voucher không hợp lệ");
  }
  const client = getPromotionClient();
  const createdActive = o.value.status === "live";
  let code: string;
  try {
    code = await client.createVoucher({
      sessionId: id,
      sellerId,
      active: createdActive,
      discountType: input.discountType,
      discountValue,
      minOrderAmount: num(input.minOrderAmount),
      maxDiscountAmount: num(input.maxDiscountAmount),
      usageLimit: num(input.usageLimit),
      code: typeof input.code === "string" && input.code.trim() ? input.code.trim() : undefined,
    });
  } catch (e) {
    if (e instanceof PromotionHttpError && e.status === 409) return err(409, DUPLICATE_CODE);
    console.error(`[media] voucher create failed for ${id}:`, e instanceof Error ? e.message : e);
    return err(502, VOUCHER_FAILED);
  }
  let updated: LiveSessionRow | undefined;
  try {
    [updated] = await getDb()
      .update(liveSessions)
      .set({ voucherCode: code })
      .where(and(eq(liveSessions.id, id), sql`${liveSessions.status} in ('scheduled','live')`))
      .returning();
  } catch (e) {
    // The voucher may exist in promotion without its code stored here. The sweep also re-deactivates recently
    // ended sessions, and a retry replaces the voucher; try to switch it off now as well.
    console.error(`[media] voucher store failed for ${id}:`, e instanceof Error ? e.message : e);
    await getPromotionClient().setActive(id, false).catch(() => {});
    return err(502, VOUCHER_FAILED);
  }
  if (!updated) {
    // The session ended while promotion was working: never leave an active voucher behind.
    // If these writes fail, the sweep re-runs deactivation for sessions ended in the last minutes.
    try {
      await getDb().update(liveSessions).set({ voucherSynced: false }).where(eq(liveSessions.id, id));
    } catch (e) {
      console.error(`[media] voucher unsync failed for ${id}:`, e instanceof Error ? e.message : e);
      return err(409, ENDED);
    }
    await syncVoucher(id);
    return err(409, ENDED);
  }
  if (updated.status === "live" && !createdActive) {
    // The session went live while promotion was creating the inactive voucher; that start saw no code to activate.
    try {
      await client.setActive(id, true);
    } catch (e) {
      // same as a failed activation in startSession: a reload of the studio retries
      console.error(`[media] voucher activation failed for ${id}:`, e instanceof Error ? e.message : e);
    }
  }
  await publish({ type: "live.voucher", sessionId: id, code });
  return ok(await toView(updated));
}

// ---- chat storage + internal helpers ----

export type ChatMessage = { id: string; sessionId: string; userId: string; userName: string; text: string; at: string };

const HISTORY = 50;
const BATCH_MAX = 500;

export async function recentMessages(id: string): Promise<Result<ChatMessage[]>> {
  const row = await find(id);
  if (!row) return err(404, "Không tìm thấy buổi live");
  const rows = await getDb()
    .select()
    .from(liveMessages)
    .where(eq(liveMessages.sessionId, id))
    .orderBy(desc(liveMessages.createdAt), desc(liveMessages.id))
    .limit(HISTORY);
  return ok(
    rows.reverse().map((m) => ({
      id: m.id,
      sessionId: m.sessionId,
      userId: m.userId,
      userName: m.userName,
      text: m.text,
      at: m.createdAt.toISOString(),
    })),
  );
}

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Realtime's batch. Rows are stored under the path session; malformed entries are skipped; duplicate ids are ignored. */
export async function storeMessages(id: string, messages: unknown): Promise<Result<{ stored: number }>> {
  if (!Array.isArray(messages) || messages.length > BATCH_MAX) return err(400, "messages không hợp lệ");
  const row = await find(id);
  if (!row) return err(404, "Không tìm thấy buổi live");
  const values: (typeof liveMessages.$inferInsert)[] = [];
  const seen = new Set<string>();
  for (const m of messages) {
    if (!m || typeof m !== "object") continue;
    const { id: mid, userId, userName, text, at } = m as Record<string, unknown>;
    if (typeof mid !== "string" || !UUID_RE.test(mid) || seen.has(mid)) continue;
    if (!str(userId) || !str(userName) || !str(text)) continue;
    seen.add(mid);
    const when = typeof at === "string" ? new Date(at) : null;
    values.push({
      id: mid,
      sessionId: id,
      userId,
      userName,
      text,
      ...(when && !Number.isNaN(when.getTime()) ? { createdAt: when } : {}),
    });
  }
  if (values.length === 0) return ok({ stored: 0 });
  const inserted = await getDb().insert(liveMessages).values(values).onConflictDoNothing().returning({ id: liveMessages.id });
  return ok({ stored: inserted.length });
}

export async function reportViewers(id: string, count: unknown): Promise<Result<{ peakViewers: number }>> {
  if (!UUID_RE.test(id)) return err(404, "Không tìm thấy buổi live");
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) return err(400, "count không hợp lệ");
  const [row] = await getDb()
    .update(liveSessions)
    .set({ peakViewers: sql`greatest(${liveSessions.peakViewers}, ${count})` })
    .where(eq(liveSessions.id, id))
    .returning({ peakViewers: liveSessions.peakViewers });
  return row ? ok({ peakViewers: row.peakViewers }) : err(404, "Không tìm thấy buổi live");
}

export async function sessionStatus(id: string): Promise<Result<{ status: LiveStatus; sellerId: string }>> {
  const row = await find(id);
  return row ? ok({ status: row.status as LiveStatus, sellerId: row.sellerId }) : err(404, "Không tìm thấy buổi live");
}
