"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { subscribeAuth } from "@/lib/auth";
import { refreshAccessToken } from "@/lib/api";
import { currentUserId } from "@/lib/chat";
import { shouldRecycleSocket } from "@/lib/liveState";
import { connectSocket, disconnectSocket, getSocket } from "@/lib/socket";

/**
 * Keeps the tab's socket in step with the session: connected while someone is
 * signed in, reconnected (with the new token) when the account changes, and
 * closed on logout so the next user never receives the previous one's events.
 */
export default function SocketProvider({ children }: { children: React.ReactNode }) {
  // Tokens are per portal (/, /shop, /admin), so a client-side navigation can
  // change the signed-in user: re-sync on every path change, not only on the timer.
  const pathname = usePathname();
  const syncRef = useRef<() => void>(() => {});

  useEffect(() => {
    syncRef.current();
  }, [pathname]);

  useEffect(() => {
    const s = getSocket();
    let uid: string | null = null;
    // One token refresh per refusal streak; reset on a successful connect.
    let refreshed = false;

    const sync = () => {
      const next = currentUserId();
      if (next === uid) return;
      const prev = uid;
      uid = next;
      refreshed = false;
      // A guest socket (live page) is already connected without a token:
      // recycle it so the handshake carries the new user's token.
      if (prev || shouldRecycleSocket(next, s.connected)) disconnectSocket();
      if (next) connectSocket();
    };

    const onConnect = () => {
      refreshed = false;
    };
    const onError = async (err: Error) => {
      if (err.message !== "unauthorized" || refreshed || !uid) return;
      refreshed = true;
      const expected = uid;
      const token = await refreshAccessToken();
      if (token && currentUserId() === expected) connectSocket();
    };

    // A refused socket is not retried by socket.io. When the tab regains
    // focus or the network comes back, try again (with one more refresh), so a
    // refresh that failed offline does not leave chat dead until reload.
    const revive = () => {
      sync();
      if (!uid || s.connected || s.active) return;
      refreshed = false;
      connectSocket();
    };

    syncRef.current = sync;
    s.on("connect", onConnect);
    s.on("connect_error", onError);
    sync();
    const iv = setInterval(sync, 2000);
    const unsubscribe = subscribeAuth(sync);
    window.addEventListener("focus", revive);
    window.addEventListener("online", revive);
    return () => {
      clearInterval(iv);
      unsubscribe();
      window.removeEventListener("focus", revive);
      window.removeEventListener("online", revive);
      syncRef.current = () => {};
      s.off("connect", onConnect);
      s.off("connect_error", onError);
      disconnectSocket();
    };
  }, []);

  return <>{children}</>;
}
