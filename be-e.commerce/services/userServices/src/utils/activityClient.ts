const TIMEOUT_MS = 5000;

/**
 * Deletes everything activity-service keeps about a user. Throws when it could
 * not: the caller must then keep the account, or the history would be left
 * behind with nobody able to ask for its removal.
 */
export const eraseHistory = async (userId: string): Promise<void> => {
  const base = process.env.ACTIVITY_SERVICE_URL || "http://localhost:3004";
  try {
    const res = await fetch(`${base}/internal/users/${encodeURIComponent(userId)}`, {
      method: "DELETE",
      headers: { "x-internal-secret": process.env.INTERNAL_SECRET ?? "" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`activity-service answered ${res.status}`); // i18n-ignore logged only
  } catch (error) {
    console.error("[account] history not erased:", error instanceof Error ? error.message : error);
    throw new Error("HISTORY_NOT_ERASED");
  }
};
