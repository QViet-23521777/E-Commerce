import Redis from "ioredis";

/** Tracks when a session's host (the publisher) dropped out of the LiveKit room, and the host's current connection. */
export interface HostKeys {
  markGone(sessionId: string, at: number): Promise<void>;
  /** Clears the gone mark; withSid also forgets the host sid (only once the session has ended). */
  clear(sessionId: string, withSid?: boolean): Promise<void>;
  /** ms epoch the host left, or null when present / unknown. */
  goneAt(sessionId: string): Promise<number | null>;
  /** The LiveKit participant sid of the host's latest connection, so a late participant_left of an older one is ignored. */
  /** null forgets the recorded sid. */
  setHostSid(sessionId: string, sid: string | null): Promise<void>;
  getHostSid(sessionId: string): Promise<string | null>;
}

const TTL_SEC = 7 * 60 * 60; // outlives the 6 h stale cutoff
export const hostGoneKey = (sessionId: string) => `live:hostgone:${sessionId}`;
export const hostSidKey = (sessionId: string) => `live:hostsid:${sessionId}`;

export class RedisHostKeys implements HostKeys {
  private redis: Redis;
  constructor(url: string) {
    this.redis = new Redis(url, { maxRetriesPerRequest: 2 });
    this.redis.on("error", (e) => console.error("[redis] host keys error:", e.message));
  }
  async markGone(sessionId: string, at: number) {
    await this.redis.set(hostGoneKey(sessionId), String(at), "EX", TTL_SEC);
  }
  async clear(sessionId: string, withSid = false) {
    if (withSid) await this.redis.del(hostGoneKey(sessionId), hostSidKey(sessionId));
    else await this.redis.del(hostGoneKey(sessionId));
  }
  async goneAt(sessionId: string) {
    const n = parseInt((await this.redis.get(hostGoneKey(sessionId))) ?? "", 10);
    return Number.isFinite(n) ? n : null;
  }
  async setHostSid(sessionId: string, sid: string | null) {
    if (sid) await this.redis.set(hostSidKey(sessionId), sid, "EX", TTL_SEC);
    else await this.redis.del(hostSidKey(sessionId));
  }
  async getHostSid(sessionId: string) {
    return (await this.redis.get(hostSidKey(sessionId))) || null;
  }
}

/** In-process keys; the default and what tests use. */
export class MemoryHostKeys implements HostKeys {
  private gone = new Map<string, number>();
  private sids = new Map<string, string>();
  async markGone(sessionId: string, at: number) {
    this.gone.set(sessionId, at);
  }
  async clear(sessionId: string, withSid = false) {
    this.gone.delete(sessionId);
    if (withSid) this.sids.delete(sessionId);
  }
  async goneAt(sessionId: string) {
    return this.gone.get(sessionId) ?? null;
  }
  async setHostSid(sessionId: string, sid: string | null) {
    if (sid) this.sids.set(sessionId, sid);
    else this.sids.delete(sessionId);
  }
  async getHostSid(sessionId: string) {
    return this.sids.get(sessionId) ?? null;
  }
}

let current: HostKeys = new MemoryHostKeys();
export const getHostKeys = (): HostKeys => current;
export const setHostKeys = (k: HostKeys): void => {
  current = k;
};
