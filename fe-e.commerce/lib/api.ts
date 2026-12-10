import { getAccessToken, getRefreshToken, saveTokens, clearTokens, currentKind } from "./auth";
import { isCredentialRequest } from "./authPaths";

const LOGIN_BY_KIND = {
  user: "/login",
  shop: "/shop/login",
  admin: "/admin/login",
} as const;

const _envUrl = process.env.NEXT_PUBLIC_API_URL;
const BASE = _envUrl && _envUrl.startsWith("http") ? _envUrl : "http://localhost:3000";
/** Gateway origin; lib/socket.ts connects to the same place. */
export const API_BASE = BASE;

type RequestOptions = Omit<RequestInit, "body"> & { body?: unknown };

/**
 * Trade the stored refresh token for a new access token and save it. Returns
 * null (and clears the session when the server rejects the refresh token) on
 * failure. Shared with lib/cart.ts, whose sync calls bypass apiRequest.
 */
// One refresh at a time: a second caller (socket + API request after a laptop
// wakes) would otherwise spend the same refresh token twice.
let inFlightRefresh: Promise<string | null> | null = null;

export function refreshAccessToken(): Promise<string | null> {
  if (!inFlightRefresh) {
    inFlightRefresh = doRefresh().finally(() => {
      inFlightRefresh = null;
    });
  }
  return inFlightRefresh;
}

async function doRefresh(): Promise<string | null> {
  const refresh = getRefreshToken();
  if (!refresh) return null;
  try {
    const res = await fetch(`${BASE}/api/users/refresh-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: refresh }),
    });
    if (!res.ok) { clearTokens(); return null; }
    const data = await res.json();
    const newAccess: string = data.data?.accessToken ?? data.accessToken ?? data.token;
    const newRefresh: string = data.data?.refreshToken ?? data.refreshToken ?? refresh;
    saveTokens(newAccess, newRefresh);
    return newAccess;
  } catch {
    return null;
  }
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestOptions = {},
  _retry = true,
): Promise<T> {
  const token = getAccessToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401 && _retry && !isCredentialRequest(path)) {
    const newToken = await refreshAccessToken();
    if (newToken) return apiRequest<T>(path, options, false);
    clearTokens();
    if (typeof window !== "undefined") {
      window.location.href = LOGIN_BY_KIND[currentKind()];
    }
    throw new Error("Session expired");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw { status: res.status, ...(typeof data === "object" ? data : { message: data }) };
  return data as T;
}
