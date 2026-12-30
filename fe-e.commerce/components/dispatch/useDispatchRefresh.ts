"use client";

import { useCallback, useEffect, useRef } from "react";
import { useSocketConnected, useSocketEvent } from "@/lib/socket";

const GATHER_MS = 2_500;

const hidden = () => document.visibilityState === "hidden";

/**
 * Reloads when the server says something about a dispatch changed. Changes come
 * in bursts (a truck of 80 parcels), so one reload covers everything within a
 * few seconds; while `paused` they wait until the page's own work is done, and
 * in a hidden tab until someone looks at it.
 */
export function useDispatchRefresh(load: () => void, paused = false, gatherMs = GATHER_MS): void {
  const state = useRef({ load, paused });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const missed = useRef(false);

  const run = useCallback(() => {
    timer.current = null;
    if (state.current.paused || hidden()) missed.current = true;
    else state.current.load();
  }, []);

  useEffect(() => {
    state.current = { load, paused };
    if (!paused && missed.current && !hidden()) {
      missed.current = false;
      load();
    }
  }, [load, paused]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  useEffect(() => {
    const onVisible = () => {
      if (hidden() || !missed.current || state.current.paused) return;
      missed.current = false;
      state.current.load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  useSocketEvent<{ kind?: string }>("dispatch:changed", (e) => {
    if (e?.kind === "chat") return; // messages have their own: useChatChanged
    timer.current ??= setTimeout(run, gatherMs);
  });
  // Whatever was said while the connection was down is lost: look again.
  useSocketConnected(run);
}
