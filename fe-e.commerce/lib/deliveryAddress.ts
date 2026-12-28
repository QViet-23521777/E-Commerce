// The address a buyer can reuse at checkout, as pure functions: unit-tested with `node --test`.

export interface Delivery {
  fullName: string;
  phone: string;
  line1: string;
  city: string;
  zip: string;
  lat: number;
  lng: number;
}

interface PastOrder {
  createdAt?: string;
  shippingAddress?: { [K in keyof Delivery]?: Delivery[K] | null } | null;
}

const inRange = (v: unknown, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max;

/** The newest order's address that is complete and has a map location; null for a first order. */
export function lastDelivery(orders: PastOrder[]): Delivery | null {
  const newest = [...orders].sort((a, b) => (Date.parse(b.createdAt ?? "") || 0) - (Date.parse(a.createdAt ?? "") || 0));
  for (const { shippingAddress: a } of newest) {
    const [fullName, phone, line1, city] = [a?.fullName, a?.phone, a?.line1, a?.city].map((v) => v?.trim() ?? "");
    if (fullName && phone && line1 && city && inRange(a?.lat, 90) && inRange(a?.lng, 180)) {
      return { fullName, phone, line1, city, zip: a?.zip?.trim() ?? "", lat: a.lat, lng: a.lng };
    }
  }
  return null;
}
