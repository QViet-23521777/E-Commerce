import { Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";

// Docker reports IPv4 peers as IPv4-mapped IPv6 ("::ffff:172.18.0.5").
const normalize = (ip: string) => ip.trim().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, "");

const trustedProxies = () =>
  (process.env.TRUSTED_PROXY_IPS ?? "")
    .split(",")
    .map(normalize)
    .filter(Boolean);

/**
 * The address to rate-limit and allowlist on.
 *
 * Normally the socket peer. When the peer is a proxy listed in
 * TRUSTED_PROXY_IPS (the cloudflared container), the visitor's address comes
 * from the CF-Connecting-IP header that Cloudflare sets. The header is ignored
 * from every other peer, because anyone can send it; X-Forwarded-For and
 * X-Real-IP are never read.
 */
export const clientIp = (c: Context): string => {
  let peer = "";
  try {
    peer = normalize(getConnInfo(c).remote.address ?? "");
  } catch {
    // No socket, e.g. app.request() in tests.
  }
  if (peer && trustedProxies().includes(peer)) {
    const visitor = c.req.header("cf-connecting-ip")?.trim();
    if (visitor) return normalize(visitor);
  }
  return peer;
};
