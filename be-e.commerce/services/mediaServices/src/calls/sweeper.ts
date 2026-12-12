import { and, eq, lt, inArray } from "drizzle-orm";
import { getDb } from "../db/client";
import { calls } from "../db/schema";
import { closeCall } from "./service";
import { getCallKeys } from "./store";

const RING_TIMEOUT_MS = 30_000;
const STALE_MS = 24 * 60 * 60 * 1000;

/** One bad row must not abort the rest of the sweep. */
const logRow = (name: string, id: string, e: unknown) =>
  console.error(`[media] ${name} sweep failed for call ${id}:`, e instanceof Error ? e.message : e);

export async function sweepMissed(now = new Date()): Promise<number> {
  const rows = await getDb()
    .select()
    .from(calls)
    .where(and(eq(calls.status, "ringing"), lt(calls.createdAt, new Date(now.getTime() - RING_TIMEOUT_MS))));
  let n = 0;
  for (const row of rows) {
    try {
      if (await closeCall(row, "missed", "no_answer")) n++;
    } catch (e) {
      logRow("missed", row.id, e);
    }
  }
  return n;
}

export async function sweepHeartbeats(): Promise<number> {
  const rows = await getDb().select().from(calls).where(eq(calls.status, "accepted"));
  const keys = getCallKeys();
  let n = 0;
  for (const row of rows) {
    try {
      const alive = (await keys.alive(row.id, row.callerId)) && (await keys.alive(row.id, row.calleeId));
      if (alive) continue;
      // No active key either: Redis was wiped, not a lapsed client. Leave it to sweepStale.
      if (!(await keys.hasActive(row.id))) continue;
      if (await closeCall(row, "ended", "heartbeat_lost")) n++;
    } catch (e) {
      logRow("heartbeat", row.id, e);
    }
  }
  return n;
}

export async function sweepStale(now = new Date()): Promise<number> {
  const rows = await getDb()
    .select()
    .from(calls)
    .where(and(inArray(calls.status, ["ringing", "accepted"]), lt(calls.createdAt, new Date(now.getTime() - STALE_MS))));
  let n = 0;
  for (const row of rows) {
    try {
      if (await closeCall(row, row.status === "accepted" ? "ended" : "missed", "stale")) n++;
    } catch (e) {
      logRow("stale", row.id, e);
    }
  }
  return n;
}

function safely(name: string, fn: () => Promise<number>) {
  return () => {
    fn().catch((e) => console.error(`[media] ${name} sweep failed:`, e instanceof Error ? e.message : e));
  };
}

export function startSweeps(): () => void {
  const timers = [
    setInterval(safely("missed", sweepMissed), 5_000).unref(),
    setInterval(safely("heartbeat", sweepHeartbeats), 60_000).unref(),
    setInterval(safely("stale", sweepStale), 60_000).unref(),
  ];
  return () => timers.forEach(clearInterval);
}
