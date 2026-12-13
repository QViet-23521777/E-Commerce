import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, or, sql, SQL } from "drizzle-orm";
import { getDb } from "../db/client";
import { calls, CallRow } from "../db/schema";
import { getCallKeys } from "./store";
import { lookupConversation } from "./chat";
import { MediaEvent, MediaEventType, publishMediaEvent } from "./publisher";

export type CallView = {
  id: string;
  conversationId: string;
  callerId: string;
  calleeId: string;
  callerName: string;
  calleeName: string;
  status: CallRow["status"];
  createdAt: string;
  acceptedAt: string | null;
  durationSec: number | null;
};

export type Result<T> =
  | { ok: true; value: T }
  | { ok: false; status: 400 | 403 | 404 | 409 | 502 | 503; message: string };

const err = (status: 400 | 403 | 404 | 409 | 502 | 503, message: string): Result<never> => ({ ok: false, status, message });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIVE = ["ringing", "accepted"];

const toView = (r: CallRow): CallView => ({
  id: r.id,
  conversationId: r.conversationId,
  callerId: r.callerId,
  calleeId: r.calleeId,
  callerName: r.callerName,
  calleeName: r.calleeName,
  status: r.status as CallRow["status"],
  createdAt: r.createdAt.toISOString(),
  acceptedAt: r.acceptedAt ? r.acceptedAt.toISOString() : null,
  durationSec: r.durationSec,
});

/** Redis keys and Kafka are side effects of a committed transition: log, never fail the caller. */
async function bestEffort(what: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    console.error(`[media] ${what} failed:`, e instanceof Error ? e.message : e);
  }
}

const publish = (type: MediaEventType, row: CallRow, sockets: Pick<MediaEvent, "callerSocket" | "calleeSocket"> = {}) =>
  bestEffort(`publish ${type}`, () =>
    publishMediaEvent({
      eventId: randomUUID(),
      type,
      callId: row.id,
      conversationId: row.conversationId,
      callerId: row.callerId,
      calleeId: row.calleeId,
      callerName: row.callerName,
      calleeName: row.calleeName,
      ...sockets,
      status: row.status as CallRow["status"],
      durationSec: row.durationSec,
      at: new Date().toISOString(),
    }),
  );

export async function startCall(userId: string, conversationId: string, socketId: string): Promise<Result<CallView>> {
  if (typeof socketId !== "string" || !socketId || socketId.length > 64) return err(400, "Invalid socket id");

  let conv;
  try {
    conv = await lookupConversation(conversationId);
  } catch (e) {
    console.error("[media] conversation lookup failed:", e instanceof Error ? e.message : e);
    return err(503, "Chat service unavailable");
  }
  if (!conv) return err(404, "Conversation not found");
  if (userId !== conv.buyerId && userId !== conv.shopId) return err(403, "Not a participant");
  if (conv.buyerId === conv.shopId) return err(400, "Cannot call yourself");

  const buyerIsCaller = userId === conv.buyerId;
  const calleeId = buyerIsCaller ? conv.shopId : conv.buyerId;
  const callerName = buyerIsCaller ? conv.buyerName : conv.shopName;
  const calleeName = buyerIsCaller ? conv.shopName : conv.buyerName;

  const row = await getDb().transaction(async (tx) => {
    // Sorted so two opposite calls cannot deadlock on each other's locks.
    for (const id of [userId, calleeId].sort()) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${id}))`);
    }
    const busy = await tx
      .select({ id: calls.id })
      .from(calls)
      .where(
        and(
          inArray(calls.status, LIVE),
          or(
            inArray(calls.callerId, [userId, calleeId]),
            inArray(calls.calleeId, [userId, calleeId]),
          ),
        ),
      )
      .limit(1);
    if (busy.length) return null;
    const [inserted] = await tx
      .insert(calls)
      .values({ conversationId, callerId: userId, calleeId, callerName, calleeName, status: "ringing" })
      .returning();
    return inserted;
  });
  if (!row) return err(409, "Người này đang bận");

  await bestEffort("setActive", () =>
    getCallKeys().setActive(row.id, { callerId: userId, calleeId, callerSocket: socketId, calleeSocket: "" }),
  );
  await publish("call.ringing", row, { callerSocket: socketId });
  return { ok: true, value: toView(row) };
}

type Role = "caller" | "callee" | "either";

/**
 * One guarded UPDATE ... WHERE id AND status = expected AND user holds the role.
 * 0 rows: unknown id or user not allowed to do this -> 404, otherwise the status was wrong -> 409.
 */
async function transition(
  userId: string,
  callId: string,
  role: Role,
  from: CallRow["status"],
  set: Partial<Record<keyof typeof calls.$inferInsert, unknown>>,
): Promise<Result<CallRow>> {
  if (!UUID_RE.test(callId)) return err(404, "Call not found");
  const roleCond: SQL =
    role === "caller"
      ? eq(calls.callerId, userId)
      : role === "callee"
        ? eq(calls.calleeId, userId)
        : or(eq(calls.callerId, userId), eq(calls.calleeId, userId))!;
  const db = getDb();
  const [row] = await db
    .update(calls)
    .set(set as Partial<typeof calls.$inferInsert>)
    .where(and(eq(calls.id, callId), eq(calls.status, from), roleCond))
    .returning();
  if (row) return { ok: true, value: row };
  const [existing] = await db.select({ id: calls.id }).from(calls).where(and(eq(calls.id, callId), roleCond)).limit(1);
  return existing ? err(409, "Call is not in a state that allows this") : err(404, "Call not found");
}

export async function acceptCall(userId: string, callId: string, socketId: string): Promise<Result<CallView>> {
  if (typeof socketId !== "string" || !socketId || socketId.length > 64) return err(400, "Invalid socket id");
  const r = await transition(userId, callId, "callee", "ringing", { status: "accepted", acceptedAt: sql`now()` });
  if (!r.ok) return r;
  const row = r.value;
  const keys = getCallKeys();
  const active = await keys.getActive(row.id).catch((e) => {
    console.error("[media] getActive failed on accept:", e instanceof Error ? e.message : e);
    return null;
  });
  const callerSocket = active?.callerSocket ?? "";
  if (!callerSocket) console.warn(`[media] call ${row.id} accepted without a stored caller socket`);
  await bestEffort("setActive", () =>
    keys.setActive(row.id, { callerId: row.callerId, calleeId: row.calleeId, callerSocket, calleeSocket: socketId }),
  );
  await bestEffort("beat", () => Promise.all([keys.beat(row.id, row.callerId), keys.beat(row.id, row.calleeId)]));
  await publish("call.accepted", row, { callerSocket, calleeSocket: socketId });
  return { ok: true, value: toView(row) };
}

async function finish(
  r: Result<CallRow>,
  type: MediaEventType,
): Promise<Result<CallView>> {
  if (!r.ok) return r;
  await bestEffort("clearActive", () => getCallKeys().clearActive(r.value.id));
  await publish(type, r.value);
  return { ok: true, value: toView(r.value) };
}

export const rejectCall = async (userId: string, callId: string) =>
  finish(
    await transition(userId, callId, "callee", "ringing", { status: "rejected", endedAt: sql`now()`, endReason: "rejected" }),
    "call.rejected",
  );

export const cancelCall = async (userId: string, callId: string) =>
  finish(
    await transition(userId, callId, "caller", "ringing", { status: "cancelled", endedAt: sql`now()`, endReason: "cancelled" }),
    "call.cancelled",
  );

export const endCall = async (userId: string, callId: string, reason = "hangup") =>
  finish(
    await transition(userId, callId, "either", "accepted", {
      status: "ended",
      endedAt: sql`now()`,
      endReason: reason,
      durationSec: sql`round(extract(epoch from (now() - ${calls.acceptedAt})))::int`,
    }),
    "call.ended",
  );

export async function heartbeat(userId: string, callId: string): Promise<Result<null>> {
  if (!UUID_RE.test(callId)) return err(404, "Call not found");
  const db = getDb();
  const [row] = await db
    .select()
    .from(calls)
    .where(and(eq(calls.id, callId), or(eq(calls.callerId, userId), eq(calls.calleeId, userId))))
    .limit(1);
  if (!row) return err(404, "Call not found");
  if (row.status !== "accepted") return err(409, "Call is not accepted");
  await getCallKeys().beat(callId, userId);
  return { ok: true, value: null };
}

export async function activeCallFor(userId: string): Promise<CallView | null> {
  const [row] = await getDb()
    .select()
    .from(calls)
    .where(and(inArray(calls.status, LIVE), or(eq(calls.callerId, userId), eq(calls.calleeId, userId))))
    .orderBy(desc(calls.createdAt))
    .limit(1);
  return row ? toView(row) : null;
}

/** Sweeper entry: close a ringing (-> missed) or accepted (-> ended) call. False when it already moved on. */
export async function closeCall(row: CallRow, status: "ended" | "missed", reason: string): Promise<boolean> {
  const [closed] = await getDb()
    .update(calls)
    .set({
      status,
      endedAt: sql`now()`,
      endReason: reason,
      durationSec:
        row.status === "accepted" ? sql`round(extract(epoch from (now() - ${calls.acceptedAt})))::int` : null,
    })
    .where(and(eq(calls.id, row.id), eq(calls.status, row.status)))
    .returning();
  if (!closed) return false;
  await bestEffort("clearActive", () => getCallKeys().clearActive(closed.id));
  await publish(status === "missed" ? "call.missed" : "call.ended", closed);
  return true;
}
