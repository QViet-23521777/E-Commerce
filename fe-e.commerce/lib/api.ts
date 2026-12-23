import { getAccessToken, getRefreshToken, saveTokens, clearTokens, currentKind } from "./auth";
import { currentLang, langHeaders } from "./lang";
import { toNetworkError } from "./apiError";
import { endsSession, isCredentialRequest, refreshPath } from "./authPaths";

const LOGIN_BY_KIND = {
  user: "/login",
  shop: "/shop/login",
  admin: "/admin/login",
  hub: "/hub/login",
  shipper: "/shipper/login",
} as const;

// No hooks here, and importing messages/*.json would ship both whole catalogs
// to the browser, so these two strings live in a small local table.
const ERROR_TEXT = {
  vi: {
    sessionExpired: "Phiên đăng nhập đã hết hạn", // i18n-ignore translation table
    serverBusy: "Máy chủ đang bận, bạn vui lòng thử lại sau vài giây.", // i18n-ignore translation table
  },
  en: {
    sessionExpired: "Your session has expired", // i18n-ignore translation table
    serverBusy: "The server is busy. Please try again in a few seconds.", // i18n-ignore translation table
  },
} as const;

function errorText(key: keyof (typeof ERROR_TEXT)["vi"]): string {
  return ERROR_TEXT[currentLang()][key];
}

const _envUrl = process.env.NEXT_PUBLIC_API_URL;
const BASE = _envUrl && _envUrl.startsWith("http") ? _envUrl : "http://localhost:3000";
/** Gateway origin; lib/socket.ts connects to the same place. */
export const API_BASE = BASE;

type RequestOptions = Omit<RequestInit, "body"> & {
  body?: unknown;
  /**
   * false: on an expired session just throw instead of going to the login page.
   * A refresh token the server rejects still signs the user out (see doRefresh).
   */
  redirectOn401?: boolean;
};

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
    const res = await fetch(`${BASE}${refreshPath(currentKind())}`, {
      method: "POST", // i18n-ignore HTTP method
      headers: { ...langHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: refresh }),
    });
    if (!res.ok) {
      if (endsSession(res.status)) clearTokens();
      return null;
    }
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
  const { redirectOn401 = true, ...init } = options;
  const token = getAccessToken();
  const headers: Record<string, string> = {
    ...langHeaders(),
    "Content-Type": "application/json",
    ...(init.headers as Record<string, string>),
  };
  // A caller may bring its own token (an account just made, not signed in yet).
  if (token && !headers["Authorization"]) headers["Authorization"] = `Bearer ${token}`; // i18n-ignore HTTP header

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw toNetworkError(currentLang());
  }

  if (res.status === 401 && _retry && !isCredentialRequest(path)) {
    const newToken = await refreshAccessToken();
    if (newToken) return apiRequest<T>(path, options, false);
    if (!redirectOn401) throw new Error(errorText("sessionExpired"));
    // The refresh token is still here: the server could not answer, it did not refuse.
    if (token && getRefreshToken()) throw { status: 503, message: errorText("serverBusy") };
    clearTokens();
    if (typeof window !== "undefined") {
      window.location.href = LOGIN_BY_KIND[currentKind()];
    }
    throw new Error(errorText("sessionExpired"));
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw { status: res.status, ...(typeof data === "object" ? data : { message: data }) };
  return data as T;
}
