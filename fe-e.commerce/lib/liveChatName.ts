// The realtime server builds sender names itself: "Shop" for the seller and
// "Khách hàng <last 4 chars of id>" for viewers. Map them to message keys
// (namespace "live") so they render in the chosen language.
export type LiveChatNameDesc =
  | { key: "chat.shopName" }
  | { key: "chat.guestName"; values: { id: string } };

const GUEST = /^Khách hàng ([A-Za-z0-9_-]{1,4})$/;

export function liveChatNameDesc(name: string): LiveChatNameDesc | null {
  if (name === "Shop") return { key: "chat.shopName" };
  const m = GUEST.exec(name);
  return m ? { key: "chat.guestName", values: { id: m[1] } } : null;
}
