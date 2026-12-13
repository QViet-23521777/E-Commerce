// HTTP wrappers for the media service's livestream API (through the gateway).
import { apiRequest } from "./api";
import type { LiveMessage, LiveStatus, PinnedProduct } from "./liveState";

export * from "./liveState";

export type LiveSession = {
  id: string;
  sellerId: string;
  sellerName: string;
  title: string;
  status: LiveStatus;
  pinnedProduct: PinnedProduct | null;
  voucherCode: string | null;
  viewers: number;
  peakViewers: number;
  startedAt: string | null;
  endedAt: string | null;
};

export type LiveToken = { token: string; url: string; session: LiveSession };
/** startLive returns the publisher token; the session is under `session`. */
export type LiveStart = { session: LiveSession; token: string; url: string };

export type LiveVoucherInput = {
  discountType: "fixed" | "percentage";
  discountValue: number;
  minOrderAmount?: number;
  maxDiscountAmount?: number;
  usageLimit?: number;
  code?: string;
};

type DataResponse<T> = { success: boolean; data: T };

/** Thrown by apiRequest on a non-2xx response. */
export type LiveApiError = { status?: number; message?: string };

const live = (id: string, action = "") => `/api/media/live/${encodeURIComponent(id)}${action}`;
const post = async <T>(path: string, body?: unknown): Promise<T> =>
  (await apiRequest<DataResponse<T>>(path, { method: "POST", body })).data;

export async function listLive(): Promise<LiveSession[]> {
  return (await apiRequest<DataResponse<LiveSession[]>>("/api/media/live")).data;
}

export async function getLive(id: string): Promise<LiveSession> {
  return (await apiRequest<DataResponse<LiveSession>>(live(id))).data;
}

/** Viewer token + LiveKit url. 409 once the session is not live. */
export const viewerToken = (id: string) => post<LiveToken>(live(id, "/viewer-token"));

export async function getMessages(id: string): Promise<LiveMessage[]> {
  return (await apiRequest<DataResponse<LiveMessage[]>>(live(id, "/messages"))).data;
}

export const createLive = (title: string, sellerName: string) =>
  post<LiveSession>("/api/media/live", { title, sellerName });

export async function myLives(): Promise<LiveSession[]> {
  return (await apiRequest<DataResponse<LiveSession[]>>("/api/media/live/mine")).data;
}

export const startLive = (id: string) => post<LiveStart>(live(id, "/start"));
export const endLive = (id: string) => post<LiveSession>(live(id, "/end"));
export const pinProduct = (id: string, productId: string) => post<LiveSession>(live(id, "/pin"), { productId });

export async function unpin(id: string): Promise<LiveSession> {
  return (await apiRequest<DataResponse<LiveSession>>(live(id, "/pin"), { method: "DELETE" })).data;
}

export const createLiveVoucher = (id: string, input: LiveVoucherInput) =>
  post<LiveSession>(live(id, "/voucher"), input);
