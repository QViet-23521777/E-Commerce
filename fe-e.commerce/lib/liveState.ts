// Pure state for a livestream room. No imports: unit-tested by `node --test`.

export type LiveStatus = "scheduled" | "live" | "ended";

export type PinnedProduct = {
  productId: string;
  inventoryId: string;
  sellerId: string;
  name: string;
  price: number;
  image: string;
};

export type LiveMessage = {
  id: string;
  sessionId: string;
  userId: string;
  userName: string;
  text: string;
  at: string;
};

export type LiveRoomState = {
  status: LiveStatus;
  pinned: PinnedProduct | null;
  voucher: string | null;
  viewers: number;
  messages: LiveMessage[];
};

export type LiveAction =
  | { type: "history"; messages: LiveMessage[] }
  | { type: "chat"; message: LiveMessage }
  | { type: "viewers"; count: number }
  | { type: "pinned"; product: PinnedProduct | null }
  | { type: "voucher"; code: string | null }
  | { type: "ended" }
  | { type: "started" }
  | { type: "serverError"; message: string; code?: string };

export const CHAT_INTERVAL_MS = 2000;
export const CHAT_MAX_MESSAGES = 200;

export const initialLiveState: LiveRoomState = {
  status: "live",
  pinned: null,
  voucher: null,
  viewers: 0,
  messages: [],
};

/** Appends a message unless its id is already present; keeps the newest `max`. */
export function appendChat(list: LiveMessage[], msg: LiveMessage, max = CHAT_MAX_MESSAGES): LiveMessage[] {
  if (list.some((m) => m.id === msg.id)) return list;
  const next = [...list, msg];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** A viewer count safe to show: whole, never negative. */
export function viewersCount(n: number): number {
  return Math.max(0, Math.floor(n) || 0);
}

// i18n: remove when shop live uses keys
export function viewersLabel(n: number): string {
  return `Đang xem: ${viewersCount(n)}`; // i18n-ignore shop live still uses this label
}

/** Client-side mirror of the server's 1 message / 2 s limit. */
export function canSend(lastSentAt: number, now: number): boolean {
  return now - lastSentAt >= CHAT_INTERVAL_MS;
}

export function liveReducer(state: LiveRoomState, action: LiveAction): LiveRoomState {
  switch (action.type) {
    case "history": {
      // History is older than anything already received: put it first, then dedupe.
      let messages: LiveMessage[] = [];
      for (const m of [...action.messages, ...state.messages]) messages = appendChat(messages, m);
      return { ...state, messages };
    }
    case "chat":
      return { ...state, messages: appendChat(state.messages, action.message) };
    case "viewers":
      return { ...state, viewers: action.count };
    case "pinned":
      return { ...state, pinned: action.product };
    case "voucher":
      return { ...state, voucher: action.code };
    case "ended":
      return { ...state, status: "ended" };
    case "started":
      return state.status === "ended" ? state : { ...state, status: "live" };
    case "serverError":
      // Only the ended error says anything about the room; "not started" never downgrades live/ended.
      if (action.code === "socket.liveEnded") return { ...state, status: "ended" };
      // i18n: remove after release (old realtime sends no code)
      if (action.message === "Buổi live đã kết thúc") return { ...state, status: "ended" }; // i18n-ignore old realtime wire text
      return state;
  }
}

/**
 * Whether a guest viewer's socket should be reconnected after `reason`.
 * SocketProvider closes the socket on logout ("io client disconnect") and never
 * reopens it; a live viewer who is now signed out must come back as a guest.
 * While someone is signed in, SocketProvider owns reconnecting.
 */
export function shouldReviveGuestSocket(reason: string, loggedIn: boolean): boolean {
  return reason === "io client disconnect" && !loggedIn;
}

/**
 * Whether SocketProvider must drop and reopen the socket when the signed-in
 * user changes. A live page connects a tokenless guest socket; connecting again
 * is a no-op while connected, so after login it must be recycled to present the token.
 */
export function shouldRecycleSocket(nextUserId: string | null, connected: boolean): boolean {
  return nextUserId !== null && connected;
}
