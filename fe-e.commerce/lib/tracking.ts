import { apiRequest } from "./api";
import type { DispatchView, DriverCard, DriverKind, DriverParcel } from "./dispatch";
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
  currentLegSeq: number;
  /** Simulation speed multiplier (1 = real time). */
  speed: number;
  lastLocation: { lat: number; lng: number; at: string } | null;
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
  destAddress: string | null;
  dest: TrackingPoint | null;
  eta: string | null;
}

export interface ShipperMe {
  hub: { code: string; name: string };
  /** Parcels out for delivery to buyers, for the map and GPS. */
  jobs: ShipperJob[];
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

// i18n: remove when hub and dispatch use keys (labelKey)
export const SCAN_LABEL: Record<ScanType, string> = {
  picked_up: "Đã lấy hàng", // i18n-ignore legacy table
  arrived_hub: "Đến kho", // i18n-ignore legacy table
  departed_hub: "Rời kho", // i18n-ignore legacy table
  out_for_delivery: "Đang giao", // i18n-ignore legacy table
  delivered: "Đã giao", // i18n-ignore legacy table
  failed_attempt: "Giao không thành công", // i18n-ignore legacy table
  customs_cleared: "Đã thông quan", // i18n-ignore legacy table
};

// i18n: remove when hub and dispatch use keys (labelKey)
export const STATUS_LABEL: Record<ShipmentStatus, string> = {
  created: "Đã tạo vận đơn", // i18n-ignore legacy table
  picked_up: "Đã lấy hàng", // i18n-ignore legacy table
  in_transit: "Đang vận chuyển", // i18n-ignore legacy table
  at_hub: "Tại kho", // i18n-ignore legacy table
  in_customs: "Đang thông quan", // i18n-ignore legacy table
  out_for_delivery: "Đang giao", // i18n-ignore legacy table
  delivered: "Đã giao", // i18n-ignore legacy table
  cancelled: "Đã hủy", // i18n-ignore legacy table
};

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
