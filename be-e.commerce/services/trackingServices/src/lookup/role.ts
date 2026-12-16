import { ScanError } from "../services/shipments";

type Lookup = (userId: string) => Promise<string | null>;

let override: Lookup | null = null;

/** Tests swap the user-service call for a stub; null restores it. */
export const setAccountRoleLookup = (fn: Lookup | null) => {
  override = fn;
};

const unavailable = () => new ScanError(503, "Chưa kiểm tra được tài khoản, hãy thử lại");

/**
 * Role of an account from user-service, or null when there is no such account.
 * Unlike userProfile, a service that does not answer is an error: guessing
 * would let an admin give a hub to the wrong kind of account.
 */
export const accountRole = async (userId: string): Promise<string | null> => {
  if (override) return override(userId);
  let role: unknown;
  try {
    const base = process.env.USER_SERVICE_URL ?? "http://localhost:3001";
    const res = await fetch(`${base}/internal/users/${encodeURIComponent(userId)}/role`, {
      headers: { "x-internal-secret": process.env.INTERNAL_SECRET ?? "" },
      signal: AbortSignal.timeout(3000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw unavailable();
    role = ((await res.json()) as { data?: { role?: unknown } })?.data?.role;
  } catch {
    throw unavailable();
  }
  if (typeof role !== "string") throw unavailable();
  return role;
};
