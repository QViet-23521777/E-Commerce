import { apiRequest } from "./api";

// Messages of the delivery side (tracking-service): drivers with hubs, with each
// other, and with the buyer of a parcel they are bringing. The shops' chat is
// something else.

export type StaffChatPortal = "hub" | "shipper";

export interface ChatMessage {
  id: string;
  text: string;
  at: string;
  mine: boolean;
  sender: string | null;
}
export interface ChatThread {
  id: string;
  with: "hub" | "driver" | "buyer";
  hubCode: string | null;
  /** The hub's name, the driver's code, or the order id. */
  title: string;
  ownDriver: boolean;
  unread: number;
  last: { text: string; at: string; mine: boolean } | null;
}
export type OpenedChat = ChatThread & { canSend: boolean; messages: ChatMessage[] };
/** One line of an order, as the driver may see it: no price. */
export type Goods = { name: string; image?: string | null; quantity: number };
export type ChatHub = { code: string; name: string };
/** Whom to write to. */
export type ChatTarget = { hubCode: string } | { driverCode: string } | { orderId: string };
export interface OrderChat {
  driverCode: string | null;
  canSend: boolean;
  unread: number;
  messages: ChatMessage[];
}

export const MAX_MESSAGE = 500;

const id = encodeURIComponent;
const GET = "GET"; // i18n-ignore HTTP method
const POST = "POST"; // i18n-ignore HTTP method
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await apiRequest<{ success: boolean; data: T }>(path, { method, ...(method === GET ? {} : { body: body ?? {} }) });
  return res.data;
}

export const fetchChats = (p: StaffChatPortal) => call<{ threads: ChatThread[]; hubs?: ChatHub[]; goods?: Record<string, Goods[]> }>(GET, `/api/${p}/chats`);
export const openChat = (p: StaffChatPortal, to: ChatTarget) => call<OpenedChat>(POST, `/api/${p}/chats`, to);
export const fetchChat = (p: StaffChatPortal, chatId: string) => call<OpenedChat>(GET, `/api/${p}/chats/${id(chatId)}`);
export const sendChat = (p: StaffChatPortal, chatId: string, text: string) =>
  call<OpenedChat>(POST, `/api/${p}/chats/${id(chatId)}/messages`, { text });
export const readChat = (p: StaffChatPortal, chatId: string, upTo: string) =>
  call<null>(POST, `/api/${p}/chats/${id(chatId)}/read`, { upTo });

const ofOrder = (orderId: string) => `/api/tracking/orders/${id(orderId)}/chat`;
export const fetchOrderChat = (orderId: string) => call<OrderChat>(GET, ofOrder(orderId));
export const sendOrderChat = (orderId: string, text: string) => call<OrderChat>(POST, ofOrder(orderId), { text });
export const readOrderChat = (orderId: string, upTo: string) => call<null>(POST, `${ofOrder(orderId)}/read`, { upTo });
