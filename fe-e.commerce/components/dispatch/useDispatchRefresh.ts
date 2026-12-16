"use client";

import { useCallback, useEffect, useRef } from "react";
import { useSocketConnected, useSocketEvent } from "@/lib/socket";

const GATHER_MS = 2_500;

/**
 * Reloads when the server says something about a dispatch changed. Changes come
 * in bursts (a truck of 80 parcels), so one reload covers everything within a
 * few seconds; while `paused` they wait until the page's own work is done.
 */
export function useDispatchRefresh(load: () => void, paused = false): void {
  const state = useRef({ load, paused });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const missed = useRef(false);

  const run = useCallback(() => {
    timer.current = null;
    if (state.current.paused) missed.current = true;
    else state.current.load();
  }, []);

  useEffect(() => {
    state.current = { load, paused };
    if (!paused && missed.current) {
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

  useSocketEvent("dispatch:changed", () => {
    timer.current ??= setTimeout(run, GATHER_MS);
  });
  // Whatever was said while the connection was down is lost: look again.
  useSocketConnected(run);
}
