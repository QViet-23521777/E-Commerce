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
 * TRUSTED_PROXY_IPS (the cloudflared or tailscale container), the visitor's
 * address comes from the header that proxy sets:
 *   - CF-Connecting-IP (Cloudflare tunnel), or else
 *   - the LAST X-Forwarded-For entry (Tailscale Funnel). The proxy appends the
 *     address it saw; earlier entries are whatever the visitor sent, so they
 *     are never read.
 * From every other peer both headers are ignored, because anyone can send
 * them; X-Real-IP is never read.
 */
export const clientIp = (c: Context): string => {
  let peer = "";
  try {
    peer = normalize(getConnInfo(c).remote.address ?? "");
  } catch {
    // No socket, e.g. app.request() in tests.
  }
  if (peer && trustedProxies().includes(peer)) {
    const cf = c.req.header("cf-connecting-ip")?.trim();
    if (cf) return normalize(cf);
    const forwarded = c.req.header("x-forwarded-for")?.split(",").pop()?.trim();
    if (forwarded) return normalize(forwarded);
  }
  return peer;
};
