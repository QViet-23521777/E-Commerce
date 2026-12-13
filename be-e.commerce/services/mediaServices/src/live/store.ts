import Redis from "ioredis";

/** Live viewer counts are owned by realtime (Redis `live:viewers:{id}`, TTL 30 s); media only reads them. */
export interface ViewerCount {
  get(sessionId: string): Promise<number>;
}

export const viewersKey = (sessionId: string) => `live:viewers:${sessionId}`;

export class RedisViewerCount implements ViewerCount {
  private redis: Redis;
  constructor(url: string) {
    this.redis = new Redis(url, { maxRetriesPerRequest: 2 });
    this.redis.on("error", (e) => console.error("[redis] viewer count error:", e.message));
  }
  async get(sessionId: string) {
    const n = parseInt((await this.redis.get(viewersKey(sessionId))) ?? "0", 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
}

/** In-process counts; the default (0 everywhere) and what tests use. */
export class MemoryViewerCount implements ViewerCount {
  private counts = new Map<string, number>();
  set(sessionId: string, n: number) {
    this.counts.set(sessionId, n);
  }
  async get(sessionId: string) {
    return this.counts.get(sessionId) ?? 0;
  }
}

let current: ViewerCount = new MemoryViewerCount();
export const getViewerCount = () => current;
export const setViewerCount = (v: ViewerCount) => {
  current = v;
};
