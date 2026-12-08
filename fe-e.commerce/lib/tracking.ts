import { apiRequest } from "./api";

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
}

export interface MyHub {
  hub: { code: string; name: string };
  shipments: HubShipment[];
}

export const SCAN_LABEL: Record<ScanType, string> = {
  picked_up: "Đã lấy hàng",
  arrived_hub: "Đến kho",
  departed_hub: "Rời kho",
  out_for_delivery: "Đang giao",
  delivered: "Đã giao",
  failed_attempt: "Giao không thành công",
  customs_cleared: "Đã thông quan",
};

export const STATUS_LABEL: Record<ShipmentStatus, string> = {
  created: "Đã tạo vận đơn",
  picked_up: "Đã lấy hàng",
  in_transit: "Đang vận chuyển",
  at_hub: "Tại kho",
  in_customs: "Đang thông quan",
  out_for_delivery: "Đang giao",
  delivered: "Đã giao",
  cancelled: "Đã hủy",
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
      { method: "GET" },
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
    const res = await apiRequest<DataResponse<MyHub>>("/api/tracking/hub/me", {
      method: "GET",
    });
    return res.data ?? null;
  } catch (e) {
    if ((e as { status?: number })?.status === 403) return null;
    throw e;
  }
}

/** Throws `{ status, message }` on refusal (403 / 409). */
export async function scanParcel(
  orderId: string,
  type: ScanType,
  note?: string,
): Promise<TrackingView> {
  const res = await apiRequest<DataResponse<TrackingView>>("/api/tracking/hub/scan", {
    method: "POST",
    body: { orderId, type, ...(note ? { note } : {}) },
  });
  return res.data;
}
