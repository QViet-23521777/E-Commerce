export type UserProfile = { name: string; email: string };
type Lookup = (userId: string) => Promise<UserProfile | null>;

let override: Lookup | null = null;

/** Tests swap the user-service call for a stub; null restores it. */
export const setUserProfileLookup = (fn: Lookup | null) => {
  override = fn;
};

/**
 * Name and email of an account from user-service, or null when it is gone or
 * the service does not answer. Used to show hub staff who a shipper is.
 */
export const userProfile = async (userId: string): Promise<UserProfile | null> => {
  if (override) return override(userId);
  try {
    const base = process.env.USER_SERVICE_URL ?? "http://localhost:3001";
    const res = await fetch(`${base}/api/users/profile/${encodeURIComponent(userId)}`, {
      headers: { "x-internal-secret": process.env.INTERNAL_SECRET ?? "", "x-user-id": userId },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { name?: unknown; email?: unknown } };
    const { name, email } = body?.data ?? {};
    return typeof name === "string" && typeof email === "string" ? { name, email } : null;
  } catch {
    return null;
  }
};
