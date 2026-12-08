import { createMiddleware } from "hono/factory";
import { clientIp } from "../utils/clientIp";

// Never X-Forwarded-For / X-Real-IP from the caller: they are client-supplied,
// and honouring them let `curl -H "X-Forwarded-For: 127.0.0.1"` walk straight
// past this allowlist. clientIp() reads the socket address; only when the
// socket is a trusted proxy (TRUSTED_PROXY_IPS) does it read CF-Connecting-IP
// or the last X-Forwarded-For entry, the one that proxy appended.
//
// Behind Docker a caller on the host shows up as the bridge address, which is
// why ADMIN_ALLOWED_IPS in .env.docker lists the 172.x gateway addresses.
//
// ADMIN_IP_WHITELIST_ENABLED=false turns the check off, for deployments where
// admins sign in from anywhere; they still need a password and an emailed OTP.
export const ipWhitelist = createMiddleware(async (c, next) => {
  if (process.env.ADMIN_IP_WHITELIST_ENABLED === "false") {
    await next();
    return;
  }

  const ALLOWED_IPS = (process.env.ADMIN_ALLOWED_IPS ?? "")
    .split(",")
    .map((ip) => ip.trim())
    .filter(Boolean);

  const clientIP = clientIp(c);

  if (ALLOWED_IPS.length === 0) {
    console.warn("⚠️ ADMIN_ALLOWED_IPS not set - blocking all!");
    return c.json(
      { message: "Access denied: IP whitelist not configured" },
      403,
    );
  }

  if (!clientIP || !ALLOWED_IPS.includes(clientIP)) {
    console.warn(`[ipWhitelist] blocked ${clientIP || "unknown address"}`);
    return c.json({ message: "Access denied: IP not allowed" }, 403);
  }
  await next();
});
