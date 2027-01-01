import { apiRequest } from "./api";
import { chunk, type DriverState } from "./dispatchView";
import type { ScanType } from "./tracking";

// Types and calls of the dispatch API (tracking-service): hubs looking for
// someone to carry parcels, drivers answering, admins watching.

export type DriverKind = "shipper" | "truck";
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

export type Area = "N" | "E" | "S" | "W" | "near";
/** Why a driver says no. */
export type Refusal =
  | { reason: "many" | "later"; value: number }
  | { reason: "far" | "off" }
  | { reason: "direction"; area: Area }
  | { reason: "other"; text: string };

export interface OfferView {
  id: string;
  from: string;
  to: string;
  legKind: DispatchView["legKind"];
  count: number;
  distanceKm: number | null;
  addresses: string[];
  /** Parcels in each direction from the hub; absent from an older backend, which takes no reasons either. */
  areas?: Partial<Record<Area, number>>;
  /** The nearby hub that asks for help, when it is not the driver's own. */
  helps?: string | null;
  /** Times agreed on with buyers after a failed delivery; absent from an older backend. */
  appointments?: { from: string; to: string; count: number }[];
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
  /** The time agreed on with the buyer after a failed delivery. */
  redeliver?: { from: string; to: string } | null;
  actions: ("picked_up" | "arrived")[];
}

export type RequestType = "kind" | "capacity" | "hub";
/** Not enough shippers for the buyers' parcels, or not enough drivers of any kind. */
export type Lack = "shipper" | "driver" | null;
export type HubAfter = { shippers: number; lacks: Lack; noShipper: boolean };

/** Where a driver may ask to move, given what they still carry. */
export interface Areas {
  options: { code: string; name: string }[];
  held: number;
  blocked: "several_areas" | "own_area" | "unknown_place" | null;
  lastShipper: boolean;
}

/** A hub without a shipper, or with more to carry in the next day than its drivers have room for. */
export interface Staffing {
  hubId: string;
  hubName: string;
  toBuyer: number;
  onward: number;
  pickup: number;
  shipperRoom: number;
  truckRoom: number;
  lacks: Lack;
  noShipper: boolean;
}

export interface ChangeRequest {
  id: string;
  driverId: string;
  driverCode: string;
  name: string | null;
  hubName: string | null;
  type: RequestType;
  from: string;
  to: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "withdrawn";
  decisionNote: string | null;
  createdAt: string;
  /** Both hubs after the move, for a move still to decide. */
  impact?: { from: HubAfter; to: HubAfter } | null;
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

const METHOD = { get: "GET", post: "POST", put: "PUT", patch: "PATCH" } as const; // i18n-ignore HTTP method names, never shown

async function call<T>(method: (typeof METHOD)[keyof typeof METHOD], path: string, body?: unknown): Promise<T> {
  const res = await apiRequest<{ success: boolean; data: T }>(path, { method, ...(method === METHOD.get ? {} : { body: body ?? {} }) });
  return res.data;
}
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

// Hub staff
export type AgentNoteKind = "retried" | "asked_driver" | "needs_more" | "advice" | "auto_sent" | "grouped" | "late" | "forecast" | "borrowing" | "lent";
/** What the hub has to move in the next day; `expected` is a guess for the busy hours. */
export type Forecast = { toBuyer: number; onward: number; pickup: number; expected: number; shippersOn: number; lacks: Lack };
/** What the dispatch assistant did or found for this hub; `detail` is its own words, Vietnamese only. */
export type AgentNote = {
  id: string;
  kind: AgentNoteKind;
  dispatchId: string | null;
  data: { driverCode?: string; /** "lent": the hub they help. */ hubCode?: string; count?: number; needKind?: "shipper" | "truck"; minFree?: number; orderIds?: string[] } & Partial<Forecast>;
  detail: string | null;
  createdAt: string;
  /** How a load the assistant sent out by itself stands now; absent on an older server. */
  outcome?: { status: "offering" | "waiting" | "accepted" | "cancelled"; driverCode: string | null } | null;
};
/** A hub asking this driver to start taking work. */
export type AgentAsk = { id: string; hubCode: string; hubName: string; count: number | null; createdAt: string; /** Parcels they already have are late; not about taking work. */ late?: true };
export const fetchAgentNotes = () => call<AgentNote[]>(METHOD.get, "/api/hub/agent-notes");
export const fetchAgentAsks = () => call<AgentAsk[]>(METHOD.get, "/api/shipper/agent-asks");

export const fetchHubDrivers = () => call<{ drivers: DriverCard[]; incoming: Incoming[]; noShipper?: boolean }>(METHOD.get, "/api/hub/drivers");
export const fetchDriverLog = (userId: string) => call<LogEntry[]>(METHOD.get, `/api/hub/drivers/${id(userId)}/log`);
export const createDispatch = (orderIds: string[], driverId?: string) =>
  call<DispatchView>(METHOD.post, "/api/hub/dispatches", { orderIds, ...(driverId ? { driverId } : {}) });
/** Asks one of the hub's drivers who is off to start taking work. */
export const askDriver = (userId: string, dispatchId?: string) =>
  call<{ code: string | null }>(METHOD.post, `/api/hub/drivers/${id(userId)}/ask`, dispatchId ? { dispatchId } : {});
export const cancelDispatch = (dispatchId: string) => call<null>(METHOD.post, `/api/hub/dispatches/${id(dispatchId)}/cancel`);
export const retryDispatch = (dispatchId: string) => call<DispatchView>(METHOD.post, `/api/hub/dispatches/${id(dispatchId)}/retry`);
export const handOver = (dispatchId: string, orderIds: string[]) =>
  call<BulkResult>(METHOD.post, `/api/hub/dispatches/${id(dispatchId)}/handover`, { orderIds });
export const scanMany = (orderIds: string[], type: ScanType, transport?: { company?: string; ref?: string }) =>
  call<BulkResult>(METHOD.post, "/api/hub/scans", { orderIds, type, ...(transport ? { transport } : {}) });
export const noteTransport = (orderId: string, p: { company?: string; ref?: string }) =>
  call<null>(METHOD.patch, `/api/hub/shipments/${id(orderId)}/transport`, p);

// Drivers
export const setDuty = (on: boolean) => call<DriverCard>(METHOD.put, "/api/shipper/duty", { on });
export const updateProfile = (p: { code?: string; plate?: string; vehicleType?: string }) =>
  call<DriverCard>(METHOD.patch, "/api/shipper/profile", p);
export const sendDriverLocation = (p: { lat: number; lng: number; accuracy?: number }) =>
  call<null>(METHOD.post, "/api/shipper/location", p);
export const fetchOffer = () => call<OfferView | null>(METHOD.get, "/api/shipper/offer");
export const answerOffer = (offerId: string, answer: "accept" | "decline", why?: Refusal) =>
  call<DispatchView | null>(METHOD.post, `/api/shipper/offers/${id(offerId)}/${answer}`, why);
export const reportParcels = (action: "picked_up" | "arrived", orderIds: string[]) =>
  call<BulkResult>(METHOD.post, "/api/shipper/parcels", { action, orderIds });
export const fetchMyLog = () => call<LogEntry[]>(METHOD.get, "/api/shipper/log");
export const fetchMyRequests = () => call<ChangeRequest[]>(METHOD.get, "/api/shipper/requests");
export const fetchAreas = () => call<Areas>(METHOD.get, "/api/shipper/areas");
export const createRequest = (r: { type: RequestType; value: string | number; reason: string }) =>
  call<ChangeRequest>(METHOD.post, "/api/shipper/requests", r);
export const withdrawRequest = (requestId: string) => call<null>(METHOD.post, `/api/shipper/requests/${id(requestId)}/withdraw`);

// Admins
export const fetchAllDrivers = () => call<DriverCard[]>(METHOD.get, "/api/tracking/admin/drivers");
export const fetchOpenLegs = () => call<OpenLeg[]>(METHOD.get, "/api/tracking/admin/legs");
export const fetchActivity = () => call<LogEntry[]>(METHOD.get, "/api/tracking/admin/log");
export const fetchPendingRequests = () => call<ChangeRequest[]>(METHOD.get, "/api/tracking/admin/requests?status=pending");
export const fetchStaffing = () => call<Staffing[]>(METHOD.get, "/api/tracking/admin/staffing");
export const approveRequest = (requestId: string) =>
  call<ChangeRequest>(METHOD.post, `/api/tracking/admin/requests/${id(requestId)}/approve`);
export const rejectRequest = (requestId: string, note: string) =>
  call<ChangeRequest>(METHOD.post, `/api/tracking/admin/requests/${id(requestId)}/reject`, { note });
