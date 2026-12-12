import type { Server, Socket } from "socket.io";

export type ActiveCall = { callerId: string; calleeId: string; callerSocket: string; calleeSocket: string };
export type GetActive = (callId: string) => Promise<ActiveCall | null>;

const EVENTS = ["webrtc:offer", "webrtc:answer", "webrtc:ice"] as const;
const CALL_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_DATA = 8192;
const RATE_MAX = 100;
const RATE_WINDOW_MS = 10_000;

function dataSize(data: unknown): number {
  try {
    return JSON.stringify(data)?.length ?? 0;
  } catch {
    return Infinity;
  }
}

/**
 * Relays WebRTC signaling between the two sockets of an active call. A message
 * is forwarded only to the one peer socket, and only if the sender is a party
 * of the call and the peer socket belongs to the expected user. Everything
 * else is dropped silently.
 */
export function attachSignaling(io: Server, socket: Socket, getActive: GetActive): void {
  let windowStart = 0;
  let count = 0;

  const allowed = (): boolean => {
    const now = Date.now();
    if (now - windowStart >= RATE_WINDOW_MS) {
      windowStart = now;
      count = 0;
    }
    return ++count <= RATE_MAX;
  };

  for (const event of EVENTS) {
    socket.on(event, async (payload: unknown) => {
      try {
        if (!allowed()) return;
        if (typeof payload !== "object" || payload === null) return;
        const { callId, data } = payload as { callId?: unknown; data?: unknown };
        if (typeof callId !== "string" || !CALL_ID.test(callId)) return;
        if (dataSize(data) > MAX_DATA) return;

        const active = await getActive(callId);
        if (!active || typeof active.calleeSocket !== "string" || !active.calleeSocket) return;
        if (typeof active.callerSocket !== "string" || !active.callerSocket) return;

        const userId = socket.data.userId as string | undefined;
        let otherSocket: string;
        let otherUser: string;
        if (socket.id === active.callerSocket && userId === active.callerId) {
          otherSocket = active.calleeSocket;
          otherUser = active.calleeId;
        } else if (socket.id === active.calleeSocket && userId === active.calleeId) {
          otherSocket = active.callerSocket;
          otherUser = active.callerId;
        } else {
          return;
        }

        // Socket ids come from the clients; make sure the target really is the peer's.
        const targets = await io.in(otherSocket).fetchSockets();
        if (!targets.some((t) => t.id === otherSocket && t.data.userId === otherUser)) return;

        io.to(otherSocket).emit(event, { callId, data });
      } catch {
        // dropped
      }
    });
  }
  // Rate-limit state lives in this closure and is freed with the socket.
}
