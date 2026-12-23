import { Context } from "hono";
import { rateLimiter } from "hono-rate-limiter";
import { clientIp } from "../utils/clientIp";
import { JwtUtils } from "../utils/jwtUtils";

// Key on the visitor's address, never on a client-sent X-Forwarded-For: keying
// on it would let an attacker rotate the header and evade the limit. Behind
// the tunnel (cloudflared or Tailscale Funnel) every request shares one socket
// address, so clientIp() takes the visitor's address from the header that
// trusted peer sets (CF-Connecting-IP, or the last X-Forwarded-For entry).
const clientKey = (c: Context): string => clientIp(c) || "unknown";

const STAFF = new Set(["hub_staff", "shipper", "admin", "superadmin"]);

/**
 * Hub workers, drivers and admins keep their pages open all day, often many
 * behind one warehouse address, so each gets a budget of their own. Only a
 * token we signed counts; everyone else shares the address's budget.
 */
const staffOrClientKey = (c: Context): string => {
  const auth = c.req.header("Authorization");
  if (auth?.startsWith("Bearer ")) {
    try {
      const { userId, role } = JwtUtils.verifyToken(auth.slice(7), process.env.JWT_SECRET!);
      if (userId && role && STAFF.has(role)) return `user:${userId}`;
    } catch {
      // Expired or forged: counted by address, refused by the route.
    }
  }
  return clientKey(c);
};

// Note: in-memory store, per-process. Fine for the single gateway container;
// swap in @hono-rate-limiter/redis if the gateway is ever scaled out.
const make = (windowMs: number, limit: number, skipSuccessfulRequests = false, keyGenerator = clientKey) =>
  rateLimiter({
    windowMs,
    limit,
    keyGenerator,
    standardHeaders: "draft-7",
    message: { success: false, message: "Too many requests" },
    skipSuccessfulRequests,
  });

// Broad ceiling for ordinary browsing.
export const generalLimiter = make(60_000, 120, false, staffOrClientKey);

// Password checks: each failure costs an argon2.verify on the user service.
// Only failed attempts count, so someone signing in to several accounts from
// one address (a tester, a family PC) is not locked out by correct logins.
export const loginLimiter = make(15 * 60_000, 5, true);

// Six-digit OTPs. The user service also allows only five guesses per code.
export const otpLimiter = make(15 * 60_000, 5);

// Account creation and reset-email endpoints: abuse here costs outbound email.
export const signupLimiter = make(60 * 60_000, 3);

// Applying to sell mails a code. Apart from signupLimiter: opening a shop already
// spends one of those on the new account.
export const sellerApplyLimiter = make(60 * 60_000, 5);
