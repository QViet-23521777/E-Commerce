// HTTP wrappers for the media service's call API (through the gateway).
import { apiRequest } from "./api";

export * from "./callState";

export type CallStatus = "ringing" | "accepted" | "rejected" | "cancelled" | "missed" | "ended";

export type CallView = {
  id: string;
  conversationId: string;
  callerId: string;
  calleeId: string;
  callerName: string;
  calleeName: string;
  status: CallStatus;
  createdAt: string;
  acceptedAt: string | null;
  durationSec: number | null;
};

type DataResponse<T> = { success: boolean; data: T };

/** Thrown by apiRequest on a non-2xx response. */
export type CallApiError = { status?: number; message?: string };

const call = (id: string, action: string) => `/api/media/calls/${encodeURIComponent(id)}/${action}`;

/** Rings the other party of the conversation. 409 = they are already on a call. */
export async function startCall(conversationId: string, socketId: string): Promise<CallView> {
  const res = await apiRequest<DataResponse<CallView>>("/api/media/calls", {
    method: "POST", // i18n-ignore HTTP method
    body: { conversationId, socketId },
  });
  return res.data;
}

export async function acceptCall(id: string, socketId: string): Promise<CallView> {
  const res = await apiRequest<DataResponse<CallView>>(call(id, "accept"), {
    method: "POST", // i18n-ignore HTTP method
    body: { socketId },
  });
  return res.data;
}

export async function rejectCall(id: string): Promise<void> {
  await apiRequest(call(id, "reject"), { method: "POST" }); // i18n-ignore HTTP method
}

export async function cancelCall(id: string): Promise<void> {
  await apiRequest(call(id, "cancel"), { method: "POST" }); // i18n-ignore HTTP method
}

export async function endCall(id: string): Promise<void> {
  await apiRequest(call(id, "end"), { method: "POST" }); // i18n-ignore HTTP method
}

export async function heartbeat(id: string): Promise<void> {
  await apiRequest(call(id, "heartbeat"), { method: "POST" }); // i18n-ignore HTTP method
}

/** The caller's or callee's live (ringing or accepted) call, if any. */
export async function getActiveCall(): Promise<CallView | null> {
  const res = await apiRequest<DataResponse<CallView | null>>("/api/media/calls/active", { method: "GET" }); // i18n-ignore HTTP method
  return res.data ?? null;
}

export async function getIceServers(): Promise<RTCIceServer[]> {
  const res = await apiRequest<DataResponse<{ iceServers: RTCIceServer[] }>>("/api/media/ice-servers", {
    method: "GET", // i18n-ignore HTTP method
  });
  return res.data?.iceServers ?? [];
}
