/** The order code shown to everyone, buyer, shop, hub and shipper alike: "#" and the last 8 characters. */
export function shortOrderId(orderId: string): string {
  return `#${orderId.slice(-8)}`;
}
