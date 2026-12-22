import type { Server, Socket } from "socket.io";
import type { LiveDeps } from "../live/deps";
import { createLiveChat } from "./liveChat";
import { localizedError } from "../i18n/catalog";

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const DEFAULT_VIEWER_THROTTLE_MS = 3_000;
export const DEFAULT_VIEWER_REFRESH_MS = 10_000;
const JOIN_MAX = 5;
const JOIN_WINDOW_MS = 10_000;
const ENDED = "Buổi live đã kết thúc";

const roomsByServer = new WeakMap<Server, LiveRooms>();
/** The live rooms controller attached to a server (undefined when live is not configured). */
export const liveRoomsOf = (io: Server): LiveRooms | undefined => roomsByServer.get(io);

export const liveRoom = (id: string): string => `live:${id}`;

export type LiveRooms = {
  attach(socket: Socket): void;
  /** Ends a session's room: tells everyone, then removes them from it. */
  end(sessionId: string, payload: unknown): void;
  /** A session went live: drop any cached status so joins see it at once. */
  started(sessionId: string): void;
  deliver(sessionId: string, event: "live:pinned" | "live:voucher", payload: unknown): void;
};

type RoomState = { lastRun: number; lastCount: number | null; timer: NodeJS.Timeout | null; refresh: NodeJS.Timeout | null };

/**
 * Live rooms for guests and users alike. Viewer counting: at most one recount per
 * `throttleMs` per room (leading + trailing), `live:viewers` only when the count changed,
 * and every recount refreshes the Redis cache and reports the count (peak is media's job).
 */
export function createLiveRooms(io: Server, deps: LiveDeps, throttleMs = DEFAULT_VIEWER_THROTTLE_MS,
  refreshMs = DEFAULT_VIEWER_REFRESH_MS,
  chatFlushMs?: number,
): LiveRooms {
  const chat = createLiveChat(io, deps, { flushMs: chatFlushMs, room: liveRoom });
  const states = new Map<string, RoomState>();

  async function recount(id: string, st: RoomState): Promise<void> {
    st.lastRun = Date.now();
    st.timer = null;
    if (st.refresh) clearTimeout(st.refresh);
    st.refresh = null;
    const sockets = await io.in(liveRoom(id)).fetchSockets();
    if (sockets.length === 0) {
      states.delete(id);
      return;
    }
    // The seller's own studio sits in the room too (chat, pins) but is not a viewer.
    const count = sockets.filter((s) => !s.data.userId || s.data.userId !== s.data.liveSellerId).length;
    // Keep the Redis key alive while the room stays non-empty, even with no join/leave.
    st.refresh = setTimeout(() => void recount(id, st).catch(() => {}), refreshMs);
    st.refresh.unref?.();
    if (count !== st.lastCount) {
      st.lastCount = count;
      io.to(liveRoom(id)).emit("live:viewers", { sessionId: id, count });
    }
    await Promise.allSettled([deps.viewerCache.set(id, count), deps.reportViewers(id, count)]);
  }

  function schedule(id: string): void {
    let st = states.get(id);
    if (!st) states.set(id, (st = { lastRun: 0, lastCount: null, timer: null, refresh: null }));
    if (st.timer) return;
    const wait = Math.max(0, st.lastRun + throttleMs - Date.now());
    const s = st;
    s.timer = setTimeout(() => void recount(id, s).catch(() => {}), wait);
    s.timer.unref?.();
  }

  function leave(socket: Socket): void {
    const id = socket.data.liveId as string | undefined;
    if (!id) return;
    socket.leave(liveRoom(id));
    socket.data.liveId = undefined;
    socket.data.liveSellerId = undefined;
    schedule(id);
  }

  const rooms: LiveRooms = {
    attach(socket) {
      chat.attach(socket);
      let joinWindow = 0;
      let joinCount = 0;
      socket.on("live:join", async (payload: unknown) => {
        const now = Date.now();
        if (now - joinWindow >= JOIN_WINDOW_MS) {
          joinWindow = now;
          joinCount = 0;
        }
        if (++joinCount > JOIN_MAX) return void socket.emit("live:error", localizedError(socket, "Bạn gửi quá nhanh, chờ chút nhé"));
        const id = (payload as { sessionId?: unknown } | null)?.sessionId;
        if (typeof id !== "string" || !SAFE_ID.test(id)) return;
        const fail = (message: string) => socket.emit("live:error", localizedError(socket, message));
        let info: Awaited<ReturnType<LiveDeps["status"]>>;
        try {
          info = await deps.status(id);
        } catch {
          return fail("Dịch vụ tạm thời không khả dụng");
        }
        if (info?.status === "scheduled") return fail("Buổi live chưa bắt đầu");
        // live.ended may have arrived while the status was in flight
        if (!info || info.status !== "live" || deps.isEnded?.(id)) return fail(ENDED);
        if (!socket.connected) return;
        if (socket.data.liveId && socket.data.liveId !== id) leave(socket);
        socket.join(liveRoom(id));
        socket.data.liveId = id;
        socket.data.liveSellerId = info.sellerId;
        let messages: Awaited<ReturnType<LiveDeps["history"]>> = [];
        try {
          messages = await deps.history(id);
        } catch {
          // history is best effort
        }
        if (deps.isEnded?.(id)) {
          // ended while history loaded: end() already emptied the room, make sure this socket is out too
          if (socket.data.liveId === id) leave(socket);
          return fail(ENDED);
        }
        socket.emit("live:history", { sessionId: id, messages });
        schedule(id);
      });

      socket.on("live:leave", (payload: unknown) => {
        const id = (payload as { sessionId?: unknown } | null)?.sessionId;
        if (typeof id === "string" && socket.data.liveId === id) leave(socket);
      });

      socket.on("disconnect", () => {
        const id = socket.data.liveId as string | undefined;
        if (id) schedule(id);
      });
    },

    end(sessionId, payload) {
      const room = liveRoom(sessionId);
      io.to(room).emit("live:ended", payload);
      io.in(room).socketsLeave(room);
      const st = states.get(sessionId);
      if (st?.timer) clearTimeout(st.timer);
      if (st?.refresh) clearTimeout(st.refresh);
      states.delete(sessionId);
      deps.markEnded?.(sessionId);
      deps.forget?.(sessionId);
      void chat.flush(sessionId);
    },

    started(sessionId) {
      deps.forget?.(sessionId);
    },

    deliver(sessionId, event, payload) {
      io.to(liveRoom(sessionId)).emit(event, payload);
    },
  };
  roomsByServer.set(io, rooms);
  return rooms;
}
