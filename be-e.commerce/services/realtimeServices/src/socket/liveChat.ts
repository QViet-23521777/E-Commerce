import { randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import type { LiveChatMessage, LiveDeps } from "../live/deps";
import { censor } from "./banned";
import { localizedError } from "../i18n/catalog";

export const CHAT_MAX_LEN = 200;
export const CHAT_FLUSH_MS = 2_000;
export const CHAT_FLUSH_BATCH = 20;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type LiveChatOptions = { flushMs?: number; batch?: number; room: (id: string) => string };

/** "Shop" for the session's seller, otherwise "Khách hàng " + the last 4 chars of the user id. */
export const chatUserName = (userId: string, sellerId: string | undefined): string =>
  userId === sellerId ? "Shop" : `Khách hàng ${userId.slice(-4)}`;

/**
 * Live chat: validates, rate limits, broadcasts to the room and buffers for media.
 * The buffer flushes every `flushMs` or every `batch` messages; a failed flush is retried once, then dropped.
 */
export function createLiveChat(io: Server, deps: LiveDeps, opts: LiveChatOptions) {
  const flushMs = opts.flushMs ?? CHAT_FLUSH_MS;
  const batch = opts.batch ?? CHAT_FLUSH_BATCH;
  const buffers = new Map<string, { messages: LiveChatMessage[]; timer: NodeJS.Timeout | null }>();

  async function flush(id: string): Promise<void> {
    const buf = buffers.get(id);
    if (!buf) return;
    if (buf.timer) clearTimeout(buf.timer);
    buffers.delete(id);
    if (buf.messages.length === 0) return;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await deps.flushMessages(id, buf.messages);
        return;
      } catch (err) {
        if (attempt === 1) console.error(`[realtime] live chat flush dropped ${buf.messages.length} messages for ${id}:`, (err as Error).message);
      }
    }
  }

  function buffer(id: string, message: LiveChatMessage): void {
    let buf = buffers.get(id);
    if (!buf) buffers.set(id, (buf = { messages: [], timer: null }));
    buf.messages.push(message);
    if (buf.messages.length >= batch) return void flush(id);
    if (!buf.timer) {
      buf.timer = setTimeout(() => void flush(id), flushMs);
      buf.timer.unref?.();
    }
  }

  return {
    flush,
    attach(socket: Socket): void {
      socket.on("live:chat", async (payload: unknown) => {
        const p = payload as { sessionId?: unknown; text?: unknown } | null;
        const id = p?.sessionId;
        if (typeof id !== "string" || !SAFE_ID.test(id) || typeof p?.text !== "string") return;
        const userId = socket.data.userId as string | undefined;
        if (!userId) return void socket.emit("live:error", localizedError(socket, "Đăng nhập để chat"));
        if (socket.data.liveId !== id || !socket.rooms.has(opts.room(id))) return;
        // NFC first so decomposed input matches the banned list; cut after censoring ("dm" -> "***" grows the text).
        // The raw input is bounded first (4x leaves room for NFD and shrinking replacements) so a huge payload
        // never reaches the regex.
        const raw = p.text.slice(0, CHAT_MAX_LEN * 4);
        const text = censor(raw.trim().normalize("NFC")).slice(0, CHAT_MAX_LEN).trim();
        if (!text) return;
        let allowed: boolean;
        try {
          allowed = await deps.chatRateLimit.allow(userId);
        } catch {
          return void socket.emit("live:error", localizedError(socket, "Dịch vụ tạm thời không khả dụng"));
        }
        if (!allowed) return void socket.emit("live:error", localizedError(socket, "Bạn gửi quá nhanh, chờ chút nhé"));
        if (socket.data.liveId !== id || !socket.rooms.has(opts.room(id))) return; // left while the limiter was answering
        const message: LiveChatMessage = {
          id: randomUUID(),
          sessionId: id,
          userId,
          userName: chatUserName(userId, socket.data.liveSellerId as string | undefined),
          text,
          at: new Date().toISOString(),
        };
        io.to(opts.room(id)).emit("live:chat", message);
        buffer(id, message);
      });
    },
  };
}
