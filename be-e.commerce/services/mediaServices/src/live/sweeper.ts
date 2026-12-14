import { and, eq, gt, or } from "drizzle-orm";
import { getDb } from "../db/client";
import { liveSessions } from "../db/schema";
import { endSession } from "./service";
import { getHostKeys } from "./hostKeys";
import { getVoucherDeactivator } from "./promotion";

const HOST_GONE_MS = 60_000;
// A voucher can be created in promotion while a session ends; re-deactivating recently ended sessions covers every crash point.
const RECHECK_MS = 10 * 60 * 1000;
const STALE_MS = 6 * 60 * 60 * 1000;

export { setVoucherDeactivator } from "./promotion";
export type { VoucherDeactivator } from "./promotion";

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
      await keys.clear(row.id, r?.status === "ended");
    } catch (e) {
      logRow("end", row.id, e);
    }
  }

  const pending = await db
    .select()
    .from(liveSessions)
    .where(
      and(
        eq(liveSessions.status, "ended"),
        or(eq(liveSessions.voucherSynced, false), gt(liveSessions.endedAt, new Date(now.getTime() - RECHECK_MS))),
      ),
    );
  for (const row of pending) {
    try {
      await getVoucherDeactivator().deactivate(row.id);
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
