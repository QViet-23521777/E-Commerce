"use client";

import { useEffect, useRef } from "react";
import { useSocketConnected, useSocketEvent } from "@/lib/socket";

/**
 * Loads now, and again when a message was written or read somewhere, after a
 * lost connection, and when the tab is looked at again.
 */
export function useChatChanged(load: () => void): void {
  const ref = useRef(load);
  useEffect(() => {
    ref.current = load;
    load();
  }, [load]);
  useSocketEvent<{ kind?: string }>("dispatch:changed", (e) => {
    if (e?.kind === "chat") ref.current();
  });
  useSocketConnected(() => ref.current());
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") ref.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
}
