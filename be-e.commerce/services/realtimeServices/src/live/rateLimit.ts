import type Redis from "ioredis";

export const CHAT_RATE_MS = 2_000;

/** One chat message per user per 2 s. `allow` is true when the message may go through. */
export type ChatRateLimiter = { allow(userId: string): Promise<boolean> };

/** Redis: `SET live:rl:{userId} 1 NX PX 2000` — the key existing means the user is limited. */
export function redisChatRateLimiter(redis: Redis): ChatRateLimiter {
  return {
    async allow(userId) {
      return (await redis.set(`live:rl:${userId}`, "1", "PX", CHAT_RATE_MS, "NX")) === "OK";
    },
  };
}

/** In-memory stand-in for tests. */
export function memoryChatRateLimiter(now: () => number = Date.now): ChatRateLimiter {
  const until = new Map<string, number>();
  return {
    async allow(userId) {
      const t = now();
      if ((until.get(userId) ?? 0) > t) return false;
      until.set(userId, t + CHAT_RATE_MS);
      return true;
    },
  };
}
