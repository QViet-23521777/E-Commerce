import type http from "node:http";
import { Server } from "socket.io";
import type { RealtimeConfig } from "../config";
import { verifySocketToken } from "./auth";

export const userRoom = (userId: string): string => `user:${userId}`;

/**
 * Socket.IO server on the given HTTP server. Only websocket transport, only
 * listed origins, and only sockets with a valid access token; each socket joins
 * its own user room. Clients send no events: the server only pushes.
 */
export function createSocketServer(
  httpServer: http.Server,
  cfg: Pick<RealtimeConfig, "jwtSecret" | "allowedOrigins">,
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

  io.use((socket, next) => {
    const userId = verifySocketToken(socket.handshake.auth?.token, cfg.jwtSecret);
    if (!userId) return next(new Error("unauthorized"));
    socket.data.userId = userId;
    next();
  });

  io.on("connection", (socket) => {
    socket.join(userRoom(socket.data.userId as string));
  });

  return io;
}
