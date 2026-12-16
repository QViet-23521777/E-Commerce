"use client";

import { useEffect } from "react";
import { currentUserId } from "@/lib/chat";
import { ensureSocketForLive, getSocket } from "@/lib/socket";
import { shouldReviveGuestSocket } from "@/lib/liveState";

/**
 * SocketProvider closes the socket on logout and never reopens it, which would
 * silently kill chat and viewer updates for a viewer on a live page. Reconnect
 * as a guest when the socket was closed by the client and nobody is signed in.
 */
export function useGuestSocketRevival(): void {
  useEffect(() => {
    const s = getSocket();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onDisconnect = (reason: string) => {
      // Defer: SocketProvider's auth sync may still be mid-way through a switch.
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (shouldReviveGuestSocket(reason, currentUserId() !== null) && !s.connected && !s.active) {
          ensureSocketForLive();
        }
      }, 300);
    };
    s.on("disconnect", onDisconnect);
    return () => {
      clearTimeout(timer);
      s.off("disconnect", onDisconnect);
    };
  }, []);
}
