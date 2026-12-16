import { Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { IncomingHttpHeaders } from "node:http";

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
export const visitorIp = (peer: string, headers: IncomingHttpHeaders): string => {
  const p = normalize(peer);
  if (p && trustedProxies().includes(p)) {
    const cf = header(headers, "cf-connecting-ip")?.trim();
    if (cf) return normalize(cf);
    const forwarded = header(headers, "x-forwarded-for")?.split(",").pop()?.trim();
    if (forwarded) return normalize(forwarded);
  }
  return p;
};

const header = (headers: IncomingHttpHeaders, name: string): string | undefined => {
  const v = headers[name];
  return Array.isArray(v) ? v.join(",") : v;
};

export const clientIp = (c: Context): string => {
  let peer = "";
  try {
    peer = getConnInfo(c).remote.address ?? "";
  } catch {
    // No socket, e.g. app.request() in tests.
  }
  return visitorIp(peer, {
    "cf-connecting-ip": c.req.header("cf-connecting-ip"),
    "x-forwarded-for": c.req.header("x-forwarded-for"),
  });
};
