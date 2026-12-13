import { and, eq, lt } from "drizzle-orm";
import { getDb } from "../db/client";
import { liveSessions } from "../db/schema";
import { endSession } from "./service";
import { getHostKeys } from "./hostKeys";

const HOST_GONE_MS = 60_000;
const STALE_MS = 6 * 60 * 60 * 1000;

/** Turns the session voucher off in promotion. Task 5 wires the real client; the default does nothing. */
export interface VoucherDeactivator {
  deactivate(sessionId: string): Promise<void>;
}
const noop: VoucherDeactivator = { deactivate: async () => {} };
let deactivator: VoucherDeactivator = noop;
export const setVoucherDeactivator = (d: VoucherDeactivator | null): void => {
  deactivator = d ?? noop;
};

const logRow = (name: string, id: string, e: unknown) =>
  console.error(`[media] live ${name} sweep failed for ${id}:`, e instanceof Error ? e.message : e);

/** Returns how many sessions this pass ended. One bad row must not abort the rest. */
export async function sweepLive(now = new Date()): Promise<number> {
  const db = getDb();
  const keys = getHostKeys();
  let ended = 0;

  for (const row of await db.select().from(liveSessions).where(eq(liveSessions.status, "live"))) {
    try {
      const stale = row.startedAt !== null && now.getTime() - row.startedAt.getTime() > STALE_MS;
      const goneAt = stale ? null : await keys.goneAt(row.id);
      const hostGone = goneAt !== null && now.getTime() - goneAt >= HOST_GONE_MS;
      if (!stale && !hostGone) continue;
      const r = await endSession(row.id, stale ? "stale" : "host_left");
      if (r?.status === "ended" && r.endReason === (stale ? "stale" : "host_left")) ended++;
      await keys.clear(row.id);
    } catch (e) {
      logRow("end", row.id, e);
    }
  }

  const pending = await db
    .select()
    .from(liveSessions)
    .where(and(eq(liveSessions.status, "ended"), eq(liveSessions.voucherSynced, false)));
  for (const row of pending) {
    try {
      await deactivator.deactivate(row.id);
      await db.update(liveSessions).set({ voucherSynced: true }).where(eq(liveSessions.id, row.id));
    } catch (e) {
      logRow("voucher", row.id, e);
    }
  }
  return ended;
}

export function startLiveSweep(): () => void {
  const timer = setInterval(() => {
    sweepLive().catch((e) => console.error("[media] live sweep failed:", e instanceof Error ? e.message : e));
  }, 60_000).unref();
  return () => clearInterval(timer);
}
