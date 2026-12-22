// Message keys for tracking codes. No runtime imports, so node --test can load it.
import type { ScanType, ShipmentStatus } from "./tracking";

const EVENT_CODES: Record<ScanType, true> = {
  picked_up: true,
  arrived_hub: true,
  departed_hub: true,
  out_for_delivery: true,
  delivered: true,
  failed_attempt: true,
  customs_cleared: true,
};

const STATUS_CODES: Record<ShipmentStatus, true> = {
  created: true,
  picked_up: true,
  in_transit: true,
  at_hub: true,
  in_customs: true,
  out_for_delivery: true,
  delivered: true,
  cancelled: true,
};

/**
 * Full message key for a scan or shipment code ("tracking.event.arrived_hub"),
 * or null for a code this build does not know, so the caller shows it as received.
 */
export function labelKey(group: "event" | "status", code: string): string | null {
  const known = group === "event" ? EVENT_CODES : STATUS_CODES;
  return Object.hasOwn(known, code) ? `tracking.${group}.${code}` : null;
}
