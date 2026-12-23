/** A message key (full path) plus its parameters; the component translates it. */
export interface EventPlace {
  key: string;
  params: Record<string, string>;
}

/**
 * Where a tracking event happened, for the order page's update list. The
 * backend tags delivery events with the delivering hub, but the buyer reads
 * "Delivered · Hub District 7" as "delivered to the hub"; these happen at the door.
 */
export function eventPlace(ev: { type: string; hubName: string | null }): EventPlace | null {
  if (ev.type === "delivered" || ev.type === "failed_attempt") return { key: "tracking.place.recipientAddress", params: {} };
  if (ev.type === "out_for_delivery") {
    return ev.hubName ? { key: "tracking.place.shipperLeft", params: { hub: ev.hubName } } : null;
  }
  return ev.hubName ? { key: "tracking.place.hub", params: { hub: ev.hubName } } : null;
}
