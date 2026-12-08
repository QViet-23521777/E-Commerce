import jwt from "jsonwebtoken";

/** Returns the token's `userId` claim, or null when the token is missing, malformed, expired or wrongly signed. */
export function verifySocketToken(token: unknown, secret: string): string | null {
  if (typeof token !== "string" || !token) return null;
  try {
    const payload = jwt.verify(token, secret);
    if (typeof payload !== "object" || payload === null) return null;
    const userId = (payload as { userId?: unknown }).userId;
    return typeof userId === "string" && userId ? userId : null;
  } catch {
    return null;
  }
}
