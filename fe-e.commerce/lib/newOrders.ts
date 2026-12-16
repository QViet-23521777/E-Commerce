// Pure helpers for the seller's live "new order" signal (socket event "order:new").

/** Payload of the realtime "order:new" event sent to each seller on the order. */
export type OrderNewPush = { orderId: string; amount: number; occurredAt: string };

/** Orders the seller still has to confirm: the number on the sidebar badge. */
export function toConfirmCount(orders: { fulfillmentStatus?: string | null }[]): number {
  return orders.filter((o) => o.fulfillmentStatus === "to_confirm").length;
}

/** One-line notice, e.g. "Đơn mới #0000abcd · 60.000 ₫". */
export function newOrderText(p: Pick<OrderNewPush, "orderId" | "amount">): string {
  const ref = `#${p.orderId.slice(-8)}`;
  return p.amount > 0 ? `Đơn mới ${ref} · ${p.amount.toLocaleString("vi-VN")} ₫` : `Đơn mới ${ref}`;
}
