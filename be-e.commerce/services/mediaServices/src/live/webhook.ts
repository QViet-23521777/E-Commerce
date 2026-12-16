import { eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { liveSessions } from "../db/schema";
import { LivekitNotConfigured, verifyWebhook } from "./livekit";
import { endSession } from "./service";
import { getHostKeys } from "./hostKeys";

const ROOM_RE = /^live-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** 401 when the signature or body hash does not verify; otherwise 200 (unknown rooms and events are ignored). */
export async function handleLivekitWebhook(rawBody: string, authHeader: string | undefined): Promise<200 | 401> {
  let event;
  try {
    event = await verifyWebhook(rawBody, authHeader);
  } catch (e) {
    if (e instanceof LivekitNotConfigured) throw e;
    return 401;
  }
  const id = ROOM_RE.exec(event.room?.name ?? "")?.[1];
  if (!id) return 200;

  if (event.event === "room_finished") {
    await endSession(id, "room_finished");
    return 200;
  }
  if (event.event === "participant_left" || event.event === "participant_joined") {
    const [row] = await getDb().select().from(liveSessions).where(eq(liveSessions.id, id)).limit(1);
    if (!row || row.status !== "live" || event.participant?.identity !== row.sellerId) return 200;
    const keys = getHostKeys();
    const sid = event.participant?.sid || "";
    if (event.event === "participant_joined") {
      // no sid: an older connection's sid must not outlive this join, so the next left counts
      await keys.setHostSid(id, sid || null);
      await keys.clear(id);
    } else {
      // A reconnect can deliver the old connection's participant_left after the new one joined: only the
      // recorded connection (or any, when the joined webhook was lost) counts as the host leaving.
      const current = await keys.getHostSid(id);
      if (!current || current === sid) await keys.markGone(id, Date.now());
    }
  }
  return 200;
}
