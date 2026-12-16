import type { AuthKind } from "./auth";

// Calls that check what the person typed (password, OTP, new account). A 401
// from one of these means the input was wrong, so apiRequest must show the
// server's message instead of treating it as an expired session.
const CREDENTIAL_PATHS = new Set([
  "/api/users/login",
  "/api/users/second-factor-auth",
  "/api/users/register",
  "/api/admin/login",
  "/api/admin/second-factor-auth",
  "/api/hub/login",
  "/api/shipper/login",
]);

export function isCredentialRequest(path: string): boolean {
  return CREDENTIAL_PATHS.has(path.split("?")[0]);
}

/** Where a portal trades its refresh token; the staff portals have their own. */
export function refreshPath(kind: AuthKind): string {
  return kind === "hub" || kind === "shipper" ? `/api/${kind}/refresh-token` : "/api/users/refresh-token";
}

/** Login page to offer after a password reset; `portal` comes from the page's URL. */
export function loginPathAfterReset(portal: string | null): string {
  return portal === "hub" || portal === "shipper" ? `/${portal}/login` : "/login";
}

/** Whether a failed token refresh means the session is over, or just that the server is busy. */
export function endsSession(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}
