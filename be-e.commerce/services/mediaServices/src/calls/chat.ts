export type Conversation = { buyerId: string; shopId: string; buyerName: string; shopName: string };
export type ConversationLookup = (id: string) => Promise<Conversation | null>;

const TIMEOUT_MS = 5000;

/** GET chat-service /internal/conversations/:id. 404 -> null; any other failure throws. */
const httpLookup: ConversationLookup = async (id) => {
  const base = process.env.CHAT_SERVICE_URL;
  if (!base) throw new Error("CHAT_SERVICE_URL is not set"); // i18n-ignore logged only
  const res = await fetch(`${base.replace(/\/$/, "")}/internal/conversations/${encodeURIComponent(id)}`, {
    headers: { "x-internal-secret": process.env.INTERNAL_SECRET ?? "" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`chat-service responded ${res.status}`); // i18n-ignore logged only
  const body = (await res.json()) as { data?: Conversation };
  const d = body.data;
  if (!d || !d.buyerId || !d.shopId) throw new Error("chat-service returned a malformed conversation"); // i18n-ignore logged only
  return { buyerId: d.buyerId, shopId: d.shopId, buyerName: d.buyerName ?? "", shopName: d.shopName ?? "" };
};

let current: ConversationLookup = httpLookup;

export const lookupConversation: ConversationLookup = (id) => current(id);

/** Swap the lookup (tests); null restores the HTTP one. */
export function setConversationLookup(fn: ConversationLookup | null): void {
  current = fn ?? httpLookup;
}
