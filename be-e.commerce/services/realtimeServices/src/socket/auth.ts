import jwt from "jsonwebtoken";

/**
 * Returns the token's `userId` claim, or null when the token is missing,
 * malformed, expired, wrongly signed, or belongs to hub staff or a shipper:
 * sockets bypass the gateway's authenticate(), which refuses them too.
 */
export function verifySocketToken(token: unknown, secret: string): string | null {
  if (typeof token !== "string" || !token) return null;
  try {
    const payload = jwt.verify(token, secret);
    if (typeof payload !== "object" || payload === null) return null;
    const { userId, role } = payload as { userId?: unknown; role?: unknown };
    if (role === "hub_staff" || role === "shipper") return null;
    return typeof userId === "string" && userId ? userId : null;
  } catch {
    return null;
  }
}
