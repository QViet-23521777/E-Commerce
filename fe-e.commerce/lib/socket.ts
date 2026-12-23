"use client";

import { useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";
import { API_BASE } from "./api";
import { getAccessToken } from "./auth";
import { currentLang } from "./lang";

// One socket per tab, to the gateway (which proxies /socket.io/ to
// realtime-service). The token is read on every (re)connect, so a silently
// refreshed token is picked up without recreating the socket.
let socket: Socket | null = null;

export function getSocket(): Socket {
  if (!socket) {
    socket = io(API_BASE, {
      path: "/socket.io/",
      transports: ["websocket"],
      autoConnect: false,
      auth: (cb) => cb({ token: getAccessToken(), lang: currentLang() }),
    });
  }
  return socket;
}

export function connectSocket(): void {
  const s = getSocket();
  if (!s.connected && !s.active) s.connect();
}

export function disconnectSocket(): void {
  socket?.disconnect();
}

/** Reconnect a live socket so the server sees the current language (read at handshake only). */
export function reconnectSocket(): void {
  if (!socket || !socket.connected) return;
  socket.disconnect();
  socket.connect();
}

/**
 * Live rooms are public: connect even with no token (the server treats a
 * tokenless socket as a guest). SocketProvider recycles a connected guest socket on login, and the
 * token is read on every connect, so it comes back authenticated.
 */
export function ensureSocketForLive(): void {
  connectSocket();
}

/** Listen to a server event for the component's lifetime. */
export function useSocketEvent<T>(event: string, handler: (payload: T) => void): void {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    const s = getSocket();
    const fn = (payload: T) => ref.current(payload);
    s.on(event, fn);
    return () => {
      s.off(event, fn);
    };
  }, [event]);
}

/** Runs on every connect, reconnects included: the place to refetch what was missed. */
export function useSocketConnected(onConnect: () => void): void {
  const ref = useRef(onConnect);
  useEffect(() => {
    ref.current = onConnect;
  });
  useEffect(() => {
    const s = getSocket();
    const fn = () => ref.current();
    s.on("connect", fn);
    return () => {
      s.off("connect", fn);
    };
  }, []);
}
