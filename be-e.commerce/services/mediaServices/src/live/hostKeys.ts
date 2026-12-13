import Redis from "ioredis";

/** Tracks when a session's host (the publisher) dropped out of the LiveKit room. */
export interface HostKeys {
  markGone(sessionId: string, at: number): Promise<void>;
  clear(sessionId: string): Promise<void>;
  /** ms epoch the host left, or null when present / unknown. */
  goneAt(sessionId: string): Promise<number | null>;
}

const TTL_SEC = 7 * 60 * 60; // outlives the 6 h stale cutoff
export const hostGoneKey = (sessionId: string) => `live:hostgone:${sessionId}`;

export class RedisHostKeys implements HostKeys {
  private redis: Redis;
  constructor(url: string) {
    this.redis = new Redis(url, { maxRetriesPerRequest: 2 });
    this.redis.on("error", (e) => console.error("[redis] host keys error:", e.message));
  }
  async markGone(sessionId: string, at: number) {
    await this.redis.set(hostGoneKey(sessionId), String(at), "EX", TTL_SEC);
  }
  async clear(sessionId: string) {
    await this.redis.del(hostGoneKey(sessionId));
  }
  async goneAt(sessionId: string) {
    const n = parseInt((await this.redis.get(hostGoneKey(sessionId))) ?? "", 10);
    return Number.isFinite(n) ? n : null;
  }
}

/** In-process keys; the default and what tests use. */
export class MemoryHostKeys implements HostKeys {
  private gone = new Map<string, number>();
  async markGone(sessionId: string, at: number) {
    this.gone.set(sessionId, at);
  }
  async clear(sessionId: string) {
    this.gone.delete(sessionId);
  }
  async goneAt(sessionId: string) {
    return this.gone.get(sessionId) ?? null;
  }
}

let current: HostKeys = new MemoryHostKeys();
export const getHostKeys = (): HostKeys => current;
export const setHostKeys = (k: HostKeys): void => {
  current = k;
};
