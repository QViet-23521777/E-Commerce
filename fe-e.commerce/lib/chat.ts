import { apiRequest } from "./api";
import { getUser } from "./auth";

export { callMessageLabel } from "./callLabel";

export type ChatPerspective = "buyer" | "shop";

export type ChatProductRef = {
  productId: string;
  name: string;
  image?: string;
  price?: number;
};

export type ChatConversation = {
  id: string;
  otherId: string;
  otherName: string;
  otherAvatar: string;
  lastMessage: string;
  lastSenderRole: ChatPerspective;
  lastMessageAt: string;
  unread: number;
  perspective: ChatPerspective;
};

export type ChatMessage = {
  id: string;
  senderRole: ChatPerspective;
  text: string;
  productRef?: ChatProductRef;
  kind?: "text" | "call";
  call?: { status: string; durationSec: number | null };
  createdAt: string;
};

/**
 * Appends `incoming` to `prev`, skipping ids already present. The same message
 * can arrive from the POST response, the socket echo and a reconnect refetch.
 */
export function mergeMessages(prev: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const seen = new Set(prev.map((m) => m.id));
  const fresh = incoming.filter((m) => {
    if (seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
  if (!fresh.length) return prev;
  // Ids are uuidv7: within a conversation their order is commit order, so a
  // refetch that lands after a newer push still slots into place.
  return [...prev, ...fresh].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Chat needs a logged-in user (the gateway authenticates every chat route). */
export function isChatAvailable(): boolean {
  return getUser() !== null;
}

/**
 * The signed-in user's id for the current portal, or null if logged out. The
 * ChatWidget watches this so it can drop one account's threads the moment the
 * session changes (logout or switching accounts) instead of showing them to the
 * next user — chat data is private and must never outlive its owner's session.
 */
export function currentUserId(): string | null {
  return getUser()?.userId ?? null;
}

/** Display name the buyer presents to the shop (name → email local-part → `fallback`). */
export function currentDisplayName(fallback: string): string {
  const u = getUser();
  if (!u) return fallback;
  return u.name || u.email?.split("@")[0] || fallback;
}

export async function listConversations(): Promise<ChatConversation[]> {
  const res = await apiRequest<{ success: boolean; data: ChatConversation[] }>(
    "/api/chat/conversations",
  );
  return res.data ?? [];
}

export async function getMessages(
  conversationId: string,
  after?: string,
): Promise<ChatMessage[]> {
  const qs = after ? `?after=${encodeURIComponent(after)}` : "";
  const res = await apiRequest<{ success: boolean; data: ChatMessage[] }>(
    `/api/chat/conversations/${conversationId}/messages${qs}`,
  );
  return res.data ?? [];
}

export type SendMessagePayload = {
  conversationId?: string;
  shopId?: string;
  shopName?: string;
  shopAvatar?: string;
  buyerName?: string;
  text: string;
  productRef?: ChatProductRef;
};

export async function sendMessage(
  payload: SendMessagePayload,
): Promise<{ conversationId: string; message: ChatMessage }> {
  const res = await apiRequest<{
    success: boolean;
    data: { conversationId: string; message: ChatMessage };
  }>("/api/chat/messages", { method: "POST", body: payload }); // i18n-ignore HTTP method
  return res.data;
}

export async function markRead(conversationId: string): Promise<void> {
  await apiRequest(`/api/chat/conversations/${conversationId}/read`, {
    method: "POST", // i18n-ignore HTTP method
  });
}

// --- pub-sub: lets a product page pop the global ChatWidget open to a shop ---

export type OpenChatTarget = {
  shopId: string;
  shopName: string;
  shopAvatar?: string;
  productRef?: ChatProductRef;
};

type Listener = (t: OpenChatTarget) => void;
const listeners = new Set<Listener>();

export function openChatWith(target: OpenChatTarget) {
  listeners.forEach((l) => l(target));
}

export function subscribeOpenChat(cb: Listener) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

// --- small display helpers shared by the widget + shop inbox ---

export function chatInitials(name: string): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// i18n: remove when the shop inbox (app/shop/(hub)/messages) uses chatTimeLabelFor
export function chatTimeLabel(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); // i18n-ignore legacy shop inbox label
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday"; // i18n-ignore legacy shop inbox label
  return d.toLocaleDateString([], { month: "short", day: "numeric" }); // i18n-ignore legacy shop inbox label
}

/** The formatters of useFormat() this helper needs; passed in so lib stays hook-free. */
export type ChatTimeFormat = { time(v: string): string; date(v: string): string };

/**
 * Locale-aware chatTimeLabel: today → the time, yesterday → `{ key: "chat.yesterday" }`
 * for the caller to translate (`chat.yesterday`, from the root translator), older → the short date.
 */
export function chatTimeLabelFor(iso: string, fmt: ChatTimeFormat): { key: "chat.yesterday" } | { text: string } {
  if (!iso) return { text: "" };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { text: "" };
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return { text: fmt.time(iso) };
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return { key: "chat.yesterday" };
  return { text: fmt.date(iso) };
}
