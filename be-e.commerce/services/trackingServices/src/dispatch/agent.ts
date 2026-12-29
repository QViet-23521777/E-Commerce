import { timingSafeEqual } from "crypto";
import { and, desc, eq, gt, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { Context, Next } from "hono";
import { getDb } from "../db/client";
import { AGENT_NOTE_KINDS, agentNotes, dispatches, hubStaff, hubs, shippers } from "../db/schema";
import { ScanError, now } from "../services/shipments";
import { retryDispatchAsAgent, type DispatchView } from "./engine";
import { lateParcels } from "./late";
import { Tx, pushChange, staffOf } from "./log";

// The dispatch assistant (agent-demo/): it may ask everyone again and leave notes,
// nothing else. Its own secret, so it never holds the one every service trusts.

type NoteKind = (typeof AGENT_NOTE_KINDS)[number];
export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_DETAIL = 2000;
/** A driver is asked at most once per dispatch in this time, and this many times in all. */
const ASK_AGAIN_MS = 60 * 60 * 1000;
const MAX_ASKS_PER_HOUR = 3;
const HUB_NOTES_MS = 24 * 60 * 60 * 1000;
/** How often the hub hears the same thing about one dispatch, and how often the assistant may ask everyone again. */
const REPEAT_MS: Partial<Record<NoteKind, number>> = { needs_more: 6 * 60 * 60 * 1000, advice: 10 * 60 * 1000 };
const RETRY_GAP_MS = 10 * 60 * 1000;
const MAX_RETRIES = 2;
const DRIVER_NOTES_MS = 2 * 60 * 60 * 1000;

const secretMatches = (received: string | undefined): boolean => {
  const expected = process.env.AGENT_SECRET;
  if (!received || !expected) return false;
  const a = Buffer.from(received, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Unset AGENT_SECRET turns the assistant's routes off. */
export const agentAuth = async (c: Context, next: Next) => {
  if (!secretMatches(c.req.header("x-agent-secret"))) return c.json({ success: false, message: "Unauthorized" }, 401);
  await next();
};

export const bad = () => new ScanError(400, "Dữ liệu gửi lên không hợp lệ");

const intIn = (v: unknown, min: number, max: number): number | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw bad();
  return v;
};

export const shortText = (v: unknown, max: number): string | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || v.length === 0 || v.length > max || v.includes("\0")) throw bad();
  return v;
};

export const strings = (v: unknown, min: number, max: number): string[] => {
  if (!Array.isArray(v) || v.length < min || v.length > max) throw bad();
  const out = v.map((x) => shortText(x, 128));
  if (out.some((x) => x === undefined) || new Set(out).size !== out.length) throw bad();
  return out as string[];
};

/** Only the fields a page knows how to show; anything else is refused, not stored. */
const dataOf = (v: unknown): Record<string, unknown> => {
  if (v === undefined) return {};
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw bad();
  const { driverCode, count, needKind, minFree, ...rest } = v as Record<string, unknown>;
  if (Object.keys(rest).length > 0) throw bad();
  if (needKind !== undefined && needKind !== "shipper" && needKind !== "truck") throw bad();
  const out = {
    driverCode: shortText(driverCode, 20),
    count: intIn(count, 1, 1000),
    needKind,
    minFree: intIn(minFree, 1, 1000),
  };
  return Object.fromEntries(Object.entries(out).filter(([, x]) => x !== undefined));
};

export type NoteInput = {
  hubId: unknown;
  dispatchId?: unknown;
  driverId?: unknown;
  kind: unknown;
  data?: unknown;
  detail?: unknown;
};

export const insertNote = async (
  tx: Tx,
  n: { hubId: string; dispatchId: string | null; driverId: string | null; kind: NoteKind; data: Record<string, unknown>; detail: string | null },
) => {
  await tx.insert(agentNotes).values({ ...n, createdAt: now() });
  const people = n.driverId ? [n.driverId] : await staffOf(tx, [n.hubId]);
  await pushChange(tx, "agent_note", n.dispatchId, people, n.dispatchId ?? n.driverId ?? n.hubId);
};

/** Stores one note and tells its readers; `{saved: false}` when the same driver was asked too lately. */
export const addNote = async (input: NoteInput): Promise<{ saved: boolean }> => {
  const kind = input.kind as NoteKind;
  // The last three are only ever written by the act itself (auto.ts, late.ts).
  if (!AGENT_NOTE_KINDS.includes(kind) || kind === "auto_sent" || kind === "grouped" || kind === "late") throw bad();
  if (typeof input.hubId !== "string" || !UUID.test(input.hubId)) throw bad();
  const hubId = input.hubId;
  const dispatchId = input.dispatchId === undefined ? null : input.dispatchId;
  if (dispatchId !== null && (typeof dispatchId !== "string" || !UUID.test(dispatchId))) throw bad();
  const driverId = input.driverId === undefined ? null : shortText(input.driverId, 128)!;
  // Only the hub reads the assistant's own words or a list of what it did.
  if ((kind === "asked_on_duty") !== (driverId !== null)) throw bad();
  const detail = input.detail === undefined ? null : shortText(input.detail, MAX_DETAIL)!;
  if (driverId !== null && detail !== null) throw bad();
  const data = dataOf(input.data);

  return getDb().transaction(async (tx) => {
    const [hub] = await tx.select({ id: hubs.id }).from(hubs).where(eq(hubs.id, hubId));
    if (!hub) throw new ScanError(404, "Không tìm thấy kho"); // i18n-ignore: only the assistant reads it
    if (dispatchId) {
      const [d] = await tx.select({ hubId: dispatches.hubId }).from(dispatches).where(eq(dispatches.id, dispatchId));
      if (!d || d.hubId !== hubId) throw new ScanError(404, "Không tìm thấy lượt giao việc"); // i18n-ignore: only the assistant reads it
    }
    if (driverId) {
      const [driver] = await tx.select({ onDuty: shippers.onDuty }).from(shippers).where(eq(shippers.userId, driverId)).for("update");
      if (!driver) throw new ScanError(404, "Không tìm thấy người chở"); // i18n-ignore: only the assistant reads it
      if (driver.onDuty) return { saved: false };
      const since = new Date(now().getTime() - ASK_AGAIN_MS);
      const recent = await tx
        .select({ dispatchId: agentNotes.dispatchId })
        .from(agentNotes)
        .where(and(eq(agentNotes.driverId, driverId), gt(agentNotes.createdAt, since)));
      if (recent.length >= MAX_ASKS_PER_HOUR || (dispatchId !== null && recent.some((r) => r.dispatchId === dispatchId))) {
        return { saved: false };
      }
    }
    const repeat = REPEAT_MS[kind];
    if (repeat && dispatchId && (await lastNoteAt(tx, dispatchId, kind, repeat))) return { saved: false };
    await insertNote(tx, { hubId, dispatchId, driverId, kind, data, detail });
    return { saved: true };
  });
};

/** Whether this dispatch got a note of this kind within `ms`. */
export const lastNoteAt = async (tx: Tx, dispatchId: string, kind: NoteKind, ms: number): Promise<boolean> => {
  const rows = await tx
    .select({ id: agentNotes.id })
    .from(agentNotes)
    .where(
      and(
        eq(agentNotes.dispatchId, dispatchId),
        eq(agentNotes.kind, kind),
        gt(agentNotes.createdAt, new Date(now().getTime() - ms)),
      ),
    )
    .limit(1);
  return rows.length > 0;
};

/**
 * "Gửi lại từ đầu" on the assistant's behalf; the hub reads why in the same breath.
 * At most MAX_RETRIES per dispatch, RETRY_GAP_MS apart: people who said no are asked again too.
 */
export const agentRetry = async (dispatchId: string, detail: unknown): Promise<DispatchView> => {
  const why = detail === undefined ? null : shortText(detail, MAX_DETAIL)!;
  return retryDispatchAsAgent(dispatchId, async (tx, d, view) => {
    const done = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(agentNotes)
      .where(and(eq(agentNotes.dispatchId, d.id), eq(agentNotes.kind, "retried")));
    if (done[0].n >= MAX_RETRIES || (await lastNoteAt(tx, d.id, "retried", RETRY_GAP_MS))) {
      // Thrown inside the transaction, so the retry above is undone too.
      throw new ScanError(429, "Trợ lý đã gửi lại lượt này đủ số lần"); // i18n-ignore: only the assistant reads it
    }
    await insertNote(tx, {
      hubId: d.hubId,
      dispatchId: d.id,
      driverId: null,
      kind: "retried",
      data: { count: view.orderIds.length },
      detail: why,
    });
  });
};

export type AgentNoteView = {
  id: string;
  kind: NoteKind;
  dispatchId: string | null;
  data: Record<string, unknown>;
  detail: string | null;
  createdAt: string;
  /** How the load the assistant sent out by itself stands now; null for the other notes. */
  outcome: { status: "offering" | "waiting" | "accepted" | "cancelled"; driverCode: string | null } | null;
};

const SENT_KINDS: NoteKind[] = ["auto_sent", "grouped"];

/** What the assistant told this worker's hub in the last day, newest first. */
export const hubNotes = async (staffId: string): Promise<AgentNoteView[]> => {
  const db = getDb();
  const [staff] = await db.select({ hubId: hubStaff.hubId }).from(hubStaff).where(eq(hubStaff.userId, staffId));
  if (!staff) throw new ScanError(403, "Bạn không phải nhân viên của kho nào");
  // Read apart, so a busy day of loads sent out does not push the advice off the list.
  const newest = (sent: boolean) =>
    db
      .select({ note: agentNotes, status: dispatches.status, driverCode: shippers.code })
      .from(agentNotes)
      .leftJoin(dispatches, eq(dispatches.id, agentNotes.dispatchId))
      .leftJoin(shippers, eq(shippers.userId, dispatches.driverId))
      .where(
        and(
          eq(agentNotes.hubId, staff.hubId),
          isNull(agentNotes.driverId),
          (sent ? inArray : notInArray)(agentNotes.kind, SENT_KINDS),
          gt(agentNotes.createdAt, new Date(now().getTime() - HUB_NOTES_MS)),
        ),
      )
      .orderBy(desc(agentNotes.createdAt))
      .limit(30);
  const found = [...(await newest(false)), ...(await newest(true))].sort(
    (a, b) => b.note.createdAt.getTime() - a.note.createdAt.getTime(),
  );
  // A late parcel that was delivered or moved on is no longer this hub's to chase.
  const lateIds = found.flatMap(({ note: n }) => (n.kind === "late" ? (n.data.orderIds as string[]) : []));
  const stillHere = new Set(
    lateIds.length === 0 ? [] : (await lateParcels(db, lateIds)).filter((p) => p.hubId === staff.hubId).map((p) => p.orderId),
  );
  for (const { note: n } of found) {
    if (n.kind !== "late") continue;
    const orderIds = (n.data.orderIds as string[]).filter((o) => stillHere.has(o));
    n.data = { count: orderIds.length, orderIds };
  }
  return found.filter(({ note: n }) => n.kind !== "late" || n.data.count !== 0).map(({ note: r, status, driverCode }) => ({
    id: r.id,
    kind: r.kind,
    dispatchId: r.dispatchId,
    data: r.data,
    detail: r.detail,
    createdAt: r.createdAt.toISOString(),
    outcome: SENT_KINDS.includes(r.kind) && status ? { status, driverCode } : null,
  }));
};

export type DriverAsk = { id: string; hubCode: string; hubName: string; count: number | null; createdAt: string };

/** Hubs that asked this driver to start taking work lately; empty once they did. */
export const driverAsks = async (driverId: string): Promise<DriverAsk[]> => {
  const db = getDb();
  const [driver] = await db.select({ onDuty: shippers.onDuty }).from(shippers).where(eq(shippers.userId, driverId));
  if (!driver || driver.onDuty) return [];
  const rows = await db
    .select({ id: agentNotes.id, hubCode: hubs.code, hubName: hubs.name, data: agentNotes.data, createdAt: agentNotes.createdAt })
    .from(agentNotes)
    .innerJoin(hubs, eq(hubs.id, agentNotes.hubId))
    .where(
      and(
        eq(agentNotes.driverId, driverId),
        eq(agentNotes.kind, "asked_on_duty"),
        gt(agentNotes.createdAt, new Date(now().getTime() - DRIVER_NOTES_MS)),
        // A dispatch someone took meanwhile no longer needs them.
        sql`(${agentNotes.dispatchId} IS NULL OR EXISTS (SELECT 1 FROM dispatches d WHERE d.id = ${agentNotes.dispatchId} AND d.status IN ('offering', 'waiting')))`,
      ),
    )
    .orderBy(desc(agentNotes.createdAt))
    .limit(5);
  return rows.map((r) => ({
    id: r.id,
    hubCode: r.hubCode,
    hubName: r.hubName,
    count: typeof r.data.count === "number" ? r.data.count : null,
    createdAt: r.createdAt.toISOString(),
  }));
};
