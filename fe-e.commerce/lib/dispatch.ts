import { apiRequest } from "./api";
import { chunk, type DriverState } from "./dispatchView";
import type { ScanType } from "./tracking";

// Types and calls of the dispatch API (tracking-service): hubs looking for
// someone to carry parcels, drivers answering, admins watching.

export type DriverKind = "shipper" | "truck";
// i18n: remove when dispatch uses keys
export const KIND_LABEL: Record<DriverKind, string> = { shipper: "Shipper", truck: "Xe hàng" };
export const DEFAULT_CAPACITY: Record<DriverKind, number> = { shipper: 30, truck: 300 };

export interface DriverCard {
  userId: string;
  name: string | null;
  email: string | null;
  code: string;
  kind: DriverKind;
  plate: string | null;
  vehicleType: string | null;
  capacity: number;
  held: number;
  state: DriverState;
  onDuty: boolean;
  sample: boolean;
  hubCode: string;
  hubName: string;
  tasks: { from: string; to: string; count: number; handedOver: boolean }[];
}

export interface Incoming {
  driver: DriverCard | null;
  company: string | null;
  ref: string | null;
  from: string;
  count: number;
  eta: string | null;
}

export interface DispatchView {
  id: string;
  status: "offering" | "waiting" | "accepted" | "cancelled";
  legKind: "pickup" | "transfer" | "last_mile";
  orderIds: string[];
  driverId: string | null;
  offeredTo: string | null;
  expiresAt: string | null;
}

export interface OfferView {
  id: string;
  from: string;
  to: string;
  legKind: DispatchView["legKind"];
  count: number;
  distanceKm: number | null;
  addresses: string[];
  expiresAt: string;
  serverNow: string;
}

export interface LogEntry {
  id: string;
  type: string;
  hubName: string;
  driverId: string | null;
  driverCode: string | null;
  data: Record<string, unknown>;
  at: string;
}

export interface DriverParcel {
  orderId: string;
  from: string;
  to: string;
  legKind: DispatchView["legKind"];
  handedOver: boolean;
  address: string | null;
  actions: ("picked_up" | "arrived")[];
}

export interface ChangeRequest {
  id: string;
  driverId: string;
  driverCode: string;
  name: string | null;
  hubName: string | null;
  type: "kind" | "capacity";
  from: string;
  to: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  decisionNote: string | null;
  createdAt: string;
}

export interface OpenLeg {
  orderId: string;
  from: string;
  to: string;
  mode: string;
  status: string;
  driver: { code: string; plate: string | null } | null;
  company: string | null;
  ref: string | null;
  eta: string | null;
}

/** Outcome of one action on many parcels; each succeeds or fails on its own. */
export interface BulkResult {
  done: string[];
  failed: { orderId: string; message: string }[];
}

/** Message of a refused call, or the fallback when there is none. */
export const errorText = (e: unknown, fallback: string): string => (e as { message?: string })?.message || fallback;

/** The server's message as it came, or the fallback key when there is none. */
export const errorNotice = (e: unknown, key: string): { text: string } | { key: string } => {
  const message = (e as { message?: string })?.message;
  return message ? { text: message } : { key };
};

const call = async <T>(method: "GET" | "POST" | "PUT" | "PATCH", path: string, body?: unknown): Promise<T> =>
  (await apiRequest<{ success: boolean; data: T }>(path, { method, ...(method === "GET" ? {} : { body: body ?? {} }) })).data;
const id = encodeURIComponent;

// The gateway cuts a request at 10 s, so a full truck is handled in parts.
const PART = 100;

/** Runs a bulk call in parts; a part that fails as a whole does not stop the rest. */
export async function inParts(orderIds: string[], send: (part: string[]) => Promise<BulkResult>): Promise<BulkResult> {
  const all: BulkResult = { done: [], failed: [] };
  for (const part of chunk(orderIds, PART)) {
    try {
      const r = await send(part);
      all.done.push(...r.done);
      all.failed.push(...r.failed);
    } catch (e) {
      const message = errorText(e, ""); // "" is shown as dispatch.bulk.failed
      all.failed.push(...part.map((orderId) => ({ orderId, message })));
    }
  }
  return all;
}

/** "Lý do (12 kiện)" per distinct reason, so a failed truckload stays readable. */
export function failureText(failed: BulkResult["failed"]): string {
  const reasons = new Map<string, number>();
  for (const f of failed) reasons.set(f.message, (reasons.get(f.message) ?? 0) + 1);
  return [...reasons].map(([message, n]) => `${message} (${n} kiện)`).join(" · ");
}

// Hub staff
export const fetchHubDrivers = () => call<{ drivers: DriverCard[]; incoming: Incoming[] }>("GET", "/api/hub/drivers");
export const fetchDriverLog = (userId: string) => call<LogEntry[]>("GET", `/api/hub/drivers/${id(userId)}/log`);
export const createDispatch = (orderIds: string[], driverId?: string) =>
  call<DispatchView>("POST", "/api/hub/dispatches", { orderIds, ...(driverId ? { driverId } : {}) });
export const cancelDispatch = (dispatchId: string) => call<null>("POST", `/api/hub/dispatches/${id(dispatchId)}/cancel`);
export const retryDispatch = (dispatchId: string) => call<DispatchView>("POST", `/api/hub/dispatches/${id(dispatchId)}/retry`);
export const handOver = (dispatchId: string, orderIds: string[]) =>
  call<BulkResult>("POST", `/api/hub/dispatches/${id(dispatchId)}/handover`, { orderIds });
export const scanMany = (orderIds: string[], type: ScanType, transport?: { company?: string; ref?: string }) =>
  call<BulkResult>("POST", "/api/hub/scans", { orderIds, type, ...(transport ? { transport } : {}) });
export const noteTransport = (orderId: string, p: { company?: string; ref?: string }) =>
  call<null>("PATCH", `/api/hub/shipments/${id(orderId)}/transport`, p);

// Drivers
export const setDuty = (on: boolean) => call<DriverCard>("PUT", "/api/shipper/duty", { on });
export const updateProfile = (p: { code?: string; plate?: string; vehicleType?: string }) =>
  call<DriverCard>("PATCH", "/api/shipper/profile", p);
export const sendDriverLocation = (p: { lat: number; lng: number; accuracy?: number }) =>
  call<null>("POST", "/api/shipper/location", p);
export const fetchOffer = () => call<OfferView | null>("GET", "/api/shipper/offer");
export const answerOffer = (offerId: string, answer: "accept" | "decline") =>
  call<DispatchView | null>("POST", `/api/shipper/offers/${id(offerId)}/${answer}`);
export const reportParcels = (action: "picked_up" | "arrived", orderIds: string[]) =>
  call<BulkResult>("POST", "/api/shipper/parcels", { action, orderIds });
export const fetchMyLog = () => call<LogEntry[]>("GET", "/api/shipper/log");
export const fetchMyRequests = () => call<ChangeRequest[]>("GET", "/api/shipper/requests");
export const createRequest = (r: { type: "kind" | "capacity"; value: string | number; reason: string }) =>
  call<ChangeRequest>("POST", "/api/shipper/requests", r);
export const withdrawRequest = (requestId: string) => call<null>("POST", `/api/shipper/requests/${id(requestId)}/withdraw`);

// Admins
export const fetchAllDrivers = () => call<DriverCard[]>("GET", "/api/tracking/admin/drivers");
export const fetchOpenLegs = () => call<OpenLeg[]>("GET", "/api/tracking/admin/legs");
export const fetchActivity = () => call<LogEntry[]>("GET", "/api/tracking/admin/log");
export const fetchPendingRequests = () => call<ChangeRequest[]>("GET", "/api/tracking/admin/requests?status=pending");
export const approveRequest = (requestId: string) =>
  call<ChangeRequest>("POST", `/api/tracking/admin/requests/${id(requestId)}/approve`);
export const rejectRequest = (requestId: string, note: string) =>
  call<ChangeRequest>("POST", `/api/tracking/admin/requests/${id(requestId)}/reject`, { note });
