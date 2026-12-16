/**
 * Where a tracking event happened, for the order page's update list. The
 * backend tags delivery events with the delivering hub, but the buyer reads
 * "Đã giao · Kho Quận 7" as "delivered to the hub"; these happen at the door.
 */
export function eventPlace(ev: { type: string; hubName: string | null }): string | null {
  if (ev.type === "delivered" || ev.type === "failed_attempt") return "Tại địa chỉ người nhận";
  if (ev.type === "out_for_delivery") return ev.hubName ? `Shipper rời ${ev.hubName}` : null;
  return ev.hubName;
}
