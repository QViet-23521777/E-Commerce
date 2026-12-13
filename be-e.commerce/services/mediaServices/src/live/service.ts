import { and, desc, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { liveSessions, LiveEndReason, LiveSessionRow, LiveStatus, PinnedProduct } from "../db/schema";
import { publishLiveEvent, LiveEvent } from "./events";
import { liveConfig, publisherToken, roomName, viewerToken } from "./livekit";
import { getViewerCount } from "./store";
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

const UNCONFIGURED = "Livestream chưa được cấu hình";
const ENDED = "Buổi live đã kết thúc";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TITLE_MAX = 120;
const NAME_MAX = 80;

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
    .limit(50);
  return Promise.all(rows.map(toView));
}

export async function listLive(): Promise<SessionView[]> {
  const rows = await getDb()
    .select()
    .from(liveSessions)
    .where(eq(liveSessions.status, "live"))
    .orderBy(desc(liveSessions.startedAt));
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
      await publish({ type: "live.started", sessionId: row.id, sellerId: row.sellerId, title: row.title });
    } else {
      // lost a race with a concurrent start or end
      const again = await find(row.id);
      if (!again || again.status === "ended") return err(409, ENDED);
      row = again;
    }
  }
  const token = await publisherToken(row.id, row.sellerId, row.sellerName);
  return ok({ session: await toView(row), token, url: cfg.url });
}

/** Idempotent: only the call that performs the live -> ended transition publishes live.ended. */
export async function endSession(id: string, reason: LiveEndReason): Promise<LiveSessionRow | null> {
  const [ended] = await getDb()
    .update(liveSessions)
    .set({ status: "ended", endedAt: new Date(), endReason: reason })
    .where(and(eq(liveSessions.id, id), eq(liveSessions.status, "live")))
    .returning();
  if (ended) {
    await publish({ type: "live.ended", sessionId: id, reason });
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
