import type http from "node:http";
import { Server } from "socket.io";
import type { RealtimeConfig } from "../config";
import { verifySocketToken } from "./auth";
import type { LiveDeps } from "../live/deps";
import { createLiveRooms } from "./live";
import { attachSignaling, type GetActive } from "./signaling";

export const userRoom = (userId: string): string => `user:${userId}`;

/**
 * Socket.IO server on the given HTTP server. Only websocket transport, only
 * listed origins, and only sockets without a token (guests, live only) or with a valid one; each user socket joins
 * its own user room. Clients send exactly three events, webrtc:offer, webrtc:answer
 * and webrtc:ice, relayed to the peer of an active call (when getActive is given);
 * everything else is pushed by the server.
 */
export function createSocketServer(
  httpServer: http.Server,
  cfg: Pick<RealtimeConfig, "jwtSecret" | "allowedOrigins">,
  getActive?: GetActive,
  live?: { deps: LiveDeps; viewerThrottleMs?: number; viewerRefreshMs?: number; chatFlushMs?: number },
): Server {
  const io = new Server(httpServer, {
    path: "/socket.io/",
    transports: ["websocket"],
    maxHttpBufferSize: 16_384,
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      callback(null, typeof origin === "string" && cfg.allowedOrigins.includes(origin));
    },
  });

  const rooms = live ? createLiveRooms(io, live.deps, live.viewerThrottleMs, live.viewerRefreshMs, live.chatFlushMs) : null;

  // No token at all = guest (may only join live rooms and receive). A token that is
  // present but invalid or expired is still refused, so clients keep refreshing it.
  const presented = (t: unknown) => t !== undefined && t !== null && t !== "";

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!presented(token)) return next();
    const userId = verifySocketToken(token, cfg.jwtSecret);
    if (!userId) return next(new Error("unauthorized"));
    socket.data.userId = userId;
    next();
  });

  io.on("connection", (socket) => {
    const userId = socket.data.userId as string | undefined;
    if (userId) {
      socket.join(userRoom(userId));
      if (getActive) attachSignaling(io, socket, getActive);
    }
    rooms?.attach(socket);
  });

  return io;
}
