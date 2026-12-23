// Pure helpers for the seller's live "new order" signal (socket event "order:new").

/** Payload of the realtime "order:new" event sent to each seller on the order. */
export type OrderNewPush = { orderId: string; amount: number; occurredAt: string };

/** Orders the seller still has to confirm: the number on the sidebar badge. */
export function toConfirmCount(orders: { fulfillmentStatus?: string | null }[]): number {
  return orders.filter((o) => o.fulfillmentStatus === "to_confirm").length;
}

/** Short order reference for the notice, e.g. "#0000abcd". The text around it is translated by the caller. */
export function orderRef(orderId: string): string {
  return `#${orderId.slice(-8)}`;
}
