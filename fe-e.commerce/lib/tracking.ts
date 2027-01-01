import { apiRequest } from "./api";
import type { DispatchView, DriverCard, DriverKind, DriverParcel } from "./dispatch";
import type { Slot } from "./redelivery";
import type { ShipperProfile, StaffAssignment } from "./staff";

export { labelKey } from "./trackingLabels";

export type ScanType =
  | "picked_up"
  | "arrived_hub"
  | "departed_hub"
  | "out_for_delivery"
  | "delivered"
  | "failed_attempt"
  | "customs_cleared";

export type ShipmentStatus =
  | "created"
  | "picked_up"
  | "in_transit"
  | "at_hub"
  | "in_customs"
  | "out_for_delivery"
  | "delivered"
  | "cancelled";

export interface TrackingPoint {
  lat: number;
  lng: number;
}

export interface TrackingLeg {
  seq: number;
  from: string;
  to: string;
  mode: "road" | "air" | "sea" | "last_mile";
  status: "pending" | "in_transit" | "done";
  plannedMin: number;
  departedAt: string | null;
  arrivedAt: string | null;
  fromPoint: TrackingPoint | null;
  toPoint: TrackingPoint | null;
  shape: "path" | "straight" | "arc";
  /** Encoded polyline (precision 5) when shape is "path". */
  polyline: string | null;
}

export interface TrackingEvent {
  type: ScanType;
  hubName: string | null;
  occurredAt: string;
  note: string | null;
}

export interface TrackingView {
  orderId: string;
  status: ShipmentStatus;
  eta: string | null;
  /** The day promised at the start, and days past it; absent from an older backend. */
  promisedAt?: string | null;
  daysLate?: number;
  currentLegSeq: number;
  /** Simulation speed multiplier (1 = real time). */
  speed: number;
  lastLocation: { lat: number; lng: number; at: string } | null;
  /** The shipper is on the way to this very order; absent from an older backend. */
  heading?: boolean;
  /** What happens after a failed delivery; absent from an older backend. */
  redelivery?: {
    /** choose with a time: that one is over. searching: over, and still looking for someone. contact: the hub decides with the buyer. */
    state: "choose" | "booked" | "searching" | "accepted" | "contact";
    from: string | null;
    to: string | null;
    by: "buyer" | "system" | null;
    /** Times the buyer may choose now; empty for anyone else. */
    slots: Slot[];
  } | null;
  legs: TrackingLeg[];
  events: TrackingEvent[];
}

/** Payload of the "tracking:event" socket event. */
export interface TrackingPush {
  orderId: string;
  scan: ScanType;
  hubName: string | null;
  shipmentStatus: ShipmentStatus;
  eta: string | null;
  occurredAt: string;
}

export interface HubShipment {
  orderId: string;
  status: ShipmentStatus;
  nextActions: ScanType[];
  /** Recipient name and "line1, city"; null for parcels created before they were recorded. */
  recipient?: string | null;
  address?: string | null;
  /** The shipper carrying it, once out for delivery. */
  shipperId?: string | null;
  createdAt?: string;
  /** Days past the day promised to the buyer; absent from an older backend. */
  daysLate?: number;
  /** Times it came back from the buyer; absent from an older backend. */
  attempts?: number;
  /** When it goes out again after a failed delivery; absent from an older backend. */
  redeliver?: Slot | null;
  /** The leg under way, or the one it waits for at the hub. */
  nextLeg: { from: string; to: string; mode: TrackingLeg["mode"] } | null;
  carrier: { userId: string; code: string | null; plate: string | null } | null;
  transport: { company: string | null; ref: string | null } | null;
  /** This hub's search for someone to carry it. */
  dispatch: DispatchView | null;
  dispatchable: boolean;
}

export interface MyHub {
  hub: { code: string; name: string };
  shipments: HubShipment[];
  /** The server's clock, for counting offers down. */
  serverNow: string;
  /** User ids of the shippers assigned to this hub. */
  shippers: string[];
  /** The same shippers with name and email; absent from an older backend. */
  shipperProfiles?: ShipperProfile[];
}

export interface ShipperJob {
  orderId: string;
  status: ShipmentStatus;
  /** Null for parcels created before names were recorded; absent from an older backend. */
  recipientName?: string | null;
  destAddress: string | null;
  dest: TrackingPoint | null;
  eta: string | null;
  /** The time agreed on with the buyer after a failed delivery. */
  redeliver?: Slot | null;
}

/** The road from the shipper to a stop or their hub. */
export interface ShipperRoute {
  polyline: string;
  distanceM: number;
  durationS: number;
}

export interface ShipperMe {
  /** The position is absent from an older backend. */
  hub: { code: string; name: string; lat?: number; lng?: number };
  /** The hub they help out right now; absent from an older backend. */
  workHub?: { code: string; name: string; lat?: number; lng?: number } | null;
  /** Parcels out for delivery to buyers, for the map and GPS. */
  jobs: ShipperJob[];
  /** The order being brought now; null when no trip runs. */
  currentOrderId?: string | null;
  profile: DriverCard;
  /** Everything accepted and not finished, on any leg. */
  parcels: DriverParcel[];
}

export interface AdminHub {
  code: string;
  name: string;
  type: "pickup" | "sorting" | "delivery" | "customs";
  province: string | null;
  country: string;
  staff: string[];
}

/** Payload of the "tracking:gps" socket event. */
export interface TrackingGps {
  orderId: string;
  lat: number;
  lng: number;
  at: string;
}

export const SCAN_TYPES: ScanType[] = [
  "picked_up",
  "arrived_hub",
  "departed_hub",
  "out_for_delivery",
  "delivered",
  "failed_attempt",
  "customs_cleared",
];

type DataResponse<T> = { success: boolean; data: T };

/** null only when the order has no shipment (404); any other failure throws. */
export async function fetchTracking(orderId: string): Promise<TrackingView | null> {
  try {
    const res = await apiRequest<DataResponse<TrackingView>>(
      `/api/tracking/orders/${encodeURIComponent(orderId)}`,
      { method: "GET" }, // i18n-ignore HTTP method
    );
    return res.data ?? null;
  } catch (e) {
    if ((e as { status?: number })?.status === 404) return null;
    throw e;
  }
}

/** null when the account is not assigned to a hub (403). */
export async function fetchMyHub(): Promise<MyHub | null> {
  try {
    const res = await apiRequest<DataResponse<MyHub>>("/api/hub/me", {
      method: "GET", // i18n-ignore HTTP method
    });
    return res.data ?? null;
  } catch (e) {
    if ((e as { status?: number })?.status === 403) return null;
    throw e;
  }
}

/** null when the account is not a shipper (403). */
export async function fetchShipperJobs(): Promise<ShipperMe | null> {
  try {
    const res = await apiRequest<DataResponse<ShipperMe>>("/api/shipper/me", {
      method: "GET", // i18n-ignore HTTP method
    });
    return res.data ?? null;
  } catch (e) {
    if ((e as { status?: number })?.status === 403) return null;
    throw e;
  }
}

/** The road from here to one of my stops, or to my hub without an order; null when there is none. */
export async function fetchShipperRoute(from: TrackingPoint, orderId?: string): Promise<ShipperRoute | null> {
  const res = await apiRequest<DataResponse<ShipperRoute | null>>("/api/shipper/route", {
    method: "POST", // i18n-ignore HTTP method
    body: { lat: from.lat, lng: from.lng, ...(orderId ? { orderId } : {}) },
  });
  return res.data ?? null;
}

/** Starts or pauses the trip, or brings another order first. */
export async function setTrip(
  step: { action: "start"; at: TrackingPoint | null } | { action: "stop" } | { action: "next"; orderId: string },
): Promise<void> {
  const body =
    step.action === "start" ? { action: step.action, ...(step.at ? { lat: step.at.lat, lng: step.at.lng } : {}) } : step;
  await apiRequest("/api/shipper/trip", { method: "POST", body }); // i18n-ignore HTTP method
}

/** The road from the shipper to the buyer; null unless they are on the way to this order. */
export async function fetchWay(orderId: string): Promise<ShipperRoute | null> {
  const res = await apiRequest<DataResponse<ShipperRoute | null>>(
    `/api/tracking/orders/${encodeURIComponent(orderId)}/way`,
    { method: "GET" }, // i18n-ignore HTTP method
  );
  return res.data ?? null;
}

/** The buyer's choice of a new delivery time; answers with the order as it is now. */
export async function chooseRedelivery(orderId: string, from: string): Promise<TrackingView> {
  const res = await apiRequest<DataResponse<TrackingView>>(
    `/api/tracking/orders/${encodeURIComponent(orderId)}/redelivery`,
    { method: "PUT", body: { from } }, // i18n-ignore HTTP method
  );
  return res.data;
}

/** Throws `{ status }` on refusal; 422 means the point was out of range or too fast. */
export async function sendLocation(
  orderId: string,
  p: { lat: number; lng: number; accuracy?: number },
): Promise<boolean> {
  const res = await apiRequest<DataResponse<{ accepted: boolean }>>(
    `/api/shipper/orders/${encodeURIComponent(orderId)}/location`,
    { method: "POST", body: p }, // i18n-ignore HTTP method
  );
  return !!res.data?.accepted;
}

export async function completeJob(
  orderId: string,
  result: "delivered" | "failed",
  note?: string,
): Promise<TrackingView> {
  const res = await apiRequest<DataResponse<TrackingView>>(
    `/api/shipper/orders/${encodeURIComponent(orderId)}/complete`,
    { method: "POST", body: { result, ...(note ? { note } : {}) } }, // i18n-ignore HTTP method
  );
  return res.data;
}

export async function fetchAdminHubs(): Promise<AdminHub[]> {
  const res = await apiRequest<DataResponse<AdminHub[]>>("/api/tracking/admin/hubs", {
    method: "GET", // i18n-ignore HTTP method
  });
  return res.data ?? [];
}

/** Every hub staff member and shipper with their hub (admin only). */
export async function fetchAdminStaff(): Promise<StaffAssignment[]> {
  const res = await apiRequest<DataResponse<StaffAssignment[]>>("/api/tracking/admin/staff", {
    method: "GET", // i18n-ignore HTTP method
  });
  return res.data ?? [];
}

export async function assignHubStaff(userId: string, hubCode: string): Promise<void> {
  await apiRequest(`/api/tracking/admin/hub-staff/${encodeURIComponent(userId)}`, {
    method: "PUT", // i18n-ignore HTTP method
    body: { hubCode },
  });
}

export async function removeHubStaff(userId: string): Promise<void> {
  await apiRequest(`/api/tracking/admin/hub-staff/${encodeURIComponent(userId)}`, {
    method: "DELETE", // i18n-ignore HTTP method
  });
}

export async function assignShipper(
  userId: string,
  hubCode: string,
  opts: { kind?: DriverKind; capacity?: number } = {},
): Promise<void> {
  await apiRequest(`/api/tracking/admin/shippers/${encodeURIComponent(userId)}`, {
    method: "PUT", // i18n-ignore HTTP method
    body: { hubCode, ...opts },
  });
}

export async function removeShipper(userId: string): Promise<void> {
  await apiRequest(`/api/tracking/admin/shippers/${encodeURIComponent(userId)}`, {
    method: "DELETE", // i18n-ignore HTTP method
  });
}

export async function simulate(
  orderId: string,
  speed: number,
): Promise<{ started: boolean; speed: number }> {
  const res = await apiRequest<DataResponse<{ started: boolean; speed: number }>>(
    `/api/tracking/admin/shipments/${encodeURIComponent(orderId)}/simulate`,
    { method: "POST", body: { speed } }, // i18n-ignore HTTP method
  );
  return res.data;
}
