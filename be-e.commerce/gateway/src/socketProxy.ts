import type http from "node:http";
import type { Duplex } from "node:stream";
import httpProxy from "http-proxy";
import { visitorIp } from "./utils/clientIp";

const NOT_FOUND = ["HTTP/1.1 404 Not Found", "Connection: close", "Content-Length: 0", "", ""].join("\r\n");

/**
 * Proxies WebSocket upgrades on /socket.io/ to realtime-service. Hono only
 * sees HTTP requests, so upgrades bypass its middleware (rate limit, auth):
 * realtime-service checks the token, and this caps open sockets per visitor.
 * Any other upgrade path is closed.
 */
export function attachSocketProxy(server: http.Server, target: string, maxPerIp = 20): void {
  const proxy = httpProxy.createProxyServer({ target, ws: true });
  const open = new Map<string, number>();

  proxy.on("error", (err, _req, res) => {
    console.error("[socket-proxy]", err.message);
    // For ws errors `res` is the client socket.
    const sock = res as unknown as Duplex | undefined;
    if (sock && typeof sock.destroy === "function") sock.destroy();
  });

  server.on("upgrade", (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!req.url?.startsWith("/socket.io/")) {
      socket.end(NOT_FOUND);
      return;
    }
    const ip = visitorIp(req.socket.remoteAddress ?? "", req.headers);
    const count = open.get(ip) ?? 0;
    if (count >= maxPerIp) {
      socket.destroy();
      return;
    }
    open.set(ip, count + 1);
    socket.once("close", () => {
      const n = (open.get(ip) ?? 1) - 1;
      if (n <= 0) open.delete(ip);
      else open.set(ip, n);
    });
    socket.on("error", () => socket.destroy());
    proxy.ws(req, socket, head);
  });
}
