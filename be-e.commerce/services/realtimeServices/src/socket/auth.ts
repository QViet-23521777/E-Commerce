import jwt from "jsonwebtoken";

/**
 * Returns the token's user and role, or null when the token is missing,
 * malformed, expired or wrongly signed. Tokens without a role are buyers'.
 */
export function verifySocketToken(token: unknown, secret: string): { userId: string; role: string } | null {
  if (typeof token !== "string" || !token) return null;
  try {
    const payload = jwt.verify(token, secret);
    if (typeof payload !== "object" || payload === null) return null;
    const { userId, role } = payload as { userId?: unknown; role?: unknown };
    if (typeof userId !== "string" || !userId) return null;
    return { userId, role: typeof role === "string" ? role : "user" };
  } catch {
    return null;
  }
}
