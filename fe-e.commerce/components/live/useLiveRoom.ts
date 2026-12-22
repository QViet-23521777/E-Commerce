"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import { ensureSocketForLive, getSocket, useSocketConnected, useSocketEvent } from "@/lib/socket";
import {
  type LiveAction,
  type LiveMessage,
  type LiveRoomState,
  type PinnedProduct,
  initialLiveState,
  liveReducer,
} from "@/lib/liveState";

/**
 * Joins the live room's socket channel and feeds its events into liveReducer.
 * Works as a guest (no token). Never disconnects the shared socket.
 * `seed` is the state fetched over HTTP (real status, pinned product...);
 * only read on mount, so render the room under key={sessionId}.
 * `joinKey`: when it changes, the join is re-emitted (the studio changes it once
 * the session goes live, since the server refuses to join a non-live session).
 */
export function useLiveRoom(
  sessionId: string,
  seed?: Partial<LiveRoomState>,
  joinKey?: unknown,
): {
  state: LiveRoomState;
  apply: (action: LiveAction) => void;
  send: (text: string) => void;
  error: string | null;
  clearError: () => void;
} {
  const [state, dispatch] = useReducer(liveReducer, seed, (s) => ({ ...initialLiveState, ...s }));
  const [error, setError] = useReducer((_: string | null, e: string | null) => e, null);
  const idRef = useRef(sessionId);
  const endedRef = useRef(state.status === "ended");
  useEffect(() => {
    idRef.current = sessionId;
    endedRef.current = state.status === "ended";
  });

  const join = useCallback(() => {
    if (endedRef.current) return; // the server refuses a finished session anyway
    getSocket().emit("live:join", { sessionId: idRef.current });
  }, []);

  // Emit on mount (if already connected) and on every (re)connect.
  useSocketConnected(join);
  const lastJoinKey = useRef(joinKey);
  useEffect(() => {
    if (Object.is(lastJoinKey.current, joinKey)) return;
    lastJoinKey.current = joinKey;
    setError(null);
    const s = getSocket();
    if (s.connected) join();
  }, [joinKey, join]);
  useEffect(() => {
    ensureSocketForLive();
    const s = getSocket();
    if (s.connected) join();
    return () => {
      s.emit("live:leave", { sessionId });
    };
  }, [sessionId, join]);

  const mine = (p: { sessionId: string }) => p.sessionId === idRef.current;
  useSocketEvent<{ sessionId: string; messages: LiveMessage[] }>("live:history", (p) => {
    if (mine(p)) dispatch({ type: "history", messages: p.messages });
  });
  useSocketEvent<LiveMessage>("live:chat", (m) => {
    if (mine(m)) dispatch({ type: "chat", message: m });
  });
  useSocketEvent<{ sessionId: string; count: number }>("live:viewers", (p) => {
    if (mine(p)) dispatch({ type: "viewers", count: p.count });
  });
  useSocketEvent<{ sessionId: string; product: PinnedProduct | null }>("live:pinned", (p) => {
    if (mine(p)) dispatch({ type: "pinned", product: p.product });
  });
  useSocketEvent<{ sessionId: string; code: string }>("live:voucher", (p) => {
    if (mine(p)) dispatch({ type: "voucher", code: p.code });
  });
  useSocketEvent<{ sessionId: string; reason: string }>("live:ended", (p) => {
    if (mine(p)) dispatch({ type: "ended" });
  });
  useSocketEvent<{ message: string; code?: string }>("live:error", (p) => {
    setError(p.message);
    dispatch({ type: "serverError", message: p.message, code: p.code });
  });

  const send = useCallback((text: string) => {
    setError(null);
    getSocket().emit("live:chat", { sessionId: idRef.current, text });
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return { state, apply: dispatch, send, error, clearError };
}
