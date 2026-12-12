import Redis from "ioredis";

export type ActiveCall = { callerId: string; calleeId: string; callerSocket: string; calleeSocket: string };

export interface CallKeys {
  setActive(callId: string, a: ActiveCall): Promise<void>;
  clearActive(callId: string): Promise<void>;
  getActive(callId: string): Promise<ActiveCall | null>; // accept reads the caller's socket stored by startCall
  hasActive(callId: string): Promise<boolean>;
  beat(callId: string, userId: string): Promise<void>;
  alive(callId: string, userId: string): Promise<boolean>;
}

const ACTIVE_TTL_SEC = 24 * 60 * 60;
const HEARTBEAT_TTL_SEC = 120;

const activeKey = (id: string) => `call:active:${id}`;
const beatKey = (id: string, userId: string) => `call:hb:${id}:${userId}`;

export class RedisCallKeys implements CallKeys {
  private redis: Redis;
  constructor(url: string) {
    this.redis = new Redis(url, { maxRetriesPerRequest: 2 });
    this.redis.on("error", (e) => console.error("[redis] call keys error:", e.message));
  }
  async setActive(callId: string, a: ActiveCall) {
    await this.redis.set(activeKey(callId), JSON.stringify(a), "EX", ACTIVE_TTL_SEC);
  }
  async clearActive(callId: string) {
    await this.redis.del(activeKey(callId));
  }
  async getActive(callId: string) {
    const raw = await this.redis.get(activeKey(callId));
    return raw ? (JSON.parse(raw) as ActiveCall) : null;
  }
  async hasActive(callId: string) {
    return (await this.redis.exists(activeKey(callId))) === 1;
  }
  async beat(callId: string, userId: string) {
    await this.redis.set(beatKey(callId, userId), "1", "EX", HEARTBEAT_TTL_SEC);
  }
  async alive(callId: string, userId: string) {
    return (await this.redis.exists(beatKey(callId, userId))) === 1;
  }
}

/** In-process keys with the same TTLs; the default and what tests use. */
export class MemoryCallKeys implements CallKeys {
  private data = new Map<string, number>(); // key -> expiry (ms epoch)
  private actives = new Map<string, ActiveCall>();
  private put(key: string, ttlSec: number) {
    this.data.set(key, Date.now() + ttlSec * 1000);
  }
  private has(key: string) {
    const exp = this.data.get(key);
    if (exp === undefined) return false;
    if (exp <= Date.now()) {
      this.data.delete(key);
      return false;
    }
    return true;
  }
  async setActive(callId: string, a: ActiveCall) {
    this.put(activeKey(callId), ACTIVE_TTL_SEC);
    this.actives.set(callId, a);
  }
  async clearActive(callId: string) {
    this.data.delete(activeKey(callId));
    this.actives.delete(callId);
  }
  async getActive(callId: string) {
    return this.has(activeKey(callId)) ? (this.actives.get(callId) ?? null) : null;
  }
  async hasActive(callId: string) {
    return this.has(activeKey(callId));
  }
  async beat(callId: string, userId: string) {
    this.put(beatKey(callId, userId), HEARTBEAT_TTL_SEC);
  }
  async alive(callId: string, userId: string) {
    return this.has(beatKey(callId, userId));
  }
  /** Test hook: lapse one heartbeat as if its TTL ran out. */
  expire(callId: string, userId: string) {
    this.data.delete(beatKey(callId, userId));
  }
}

let current: CallKeys = new MemoryCallKeys();
export const setCallKeys = (k: CallKeys): void => {
  current = k;
};
export const getCallKeys = (): CallKeys => current;
