import Redis from "ioredis";
import { LOCATION_TTL_SEC } from "../dispatch/config";

export type GpsPoint = { lat: number; lng: number; accuracy: number | null; at: string };

/** Published on `gps:{orderId}`; the realtime service relays it as `tracking:gps`. */
export type GpsMessage = {
  orderId: string;
  buyerId: string;
  sellerIds: string[];
  lat: number;
  lng: number;
  at: string;
};

export interface GpsStore {
  getLast(orderId: string): Promise<GpsPoint | null>;
  setLast(orderId: string, p: GpsPoint): Promise<void>;
  clear(orderId: string): Promise<void>;
  publish(orderId: string, msg: GpsMessage): Promise<void>;
  /** The driver's own latest position, gone after LOCATION_TTL_SEC. */
  setDriver(userId: string, p: GpsPoint): Promise<void>;
  getDrivers(userIds: string[]): Promise<Map<string, GpsPoint>>;
  close?(): Promise<void>;
}

export const LAST_TTL_SEC = 3600;
const lastKey = (orderId: string) => `gps:last:${orderId}`;
const driverKey = (userId: string) => `gps:driver:${userId}`;
const channel = (orderId: string) => `gps:${orderId}`;

export class RedisGpsStore implements GpsStore {
  private redis: Redis;
  private down = false;

  constructor(url: string) {
    // Fail fast: a GPS ping is worth nothing if it waits for a reconnect.
    this.redis = new Redis(url, { maxRetriesPerRequest: 1, commandTimeout: 1000, enableOfflineQueue: false });
    this.redis.on("error", (err) => {
      if (this.down) return;
      this.down = true;
      console.error("[tracking] redis error:", err.message);
    });
    this.redis.on("ready", () => {
      if (this.down) console.log("[tracking] redis reconnected");
      this.down = false;
    });
  }

  async getLast(orderId: string): Promise<GpsPoint | null> {
    const raw = await this.redis.get(lastKey(orderId));
    return raw ? (JSON.parse(raw) as GpsPoint) : null;
  }

  async setLast(orderId: string, p: GpsPoint): Promise<void> {
    await this.redis.set(lastKey(orderId), JSON.stringify(p), "EX", LAST_TTL_SEC);
  }

  async clear(orderId: string): Promise<void> {
    await this.redis.del(lastKey(orderId));
  }

  async publish(orderId: string, msg: GpsMessage): Promise<void> {
    await this.redis.publish(channel(orderId), JSON.stringify(msg));
  }

  async setDriver(userId: string, p: GpsPoint): Promise<void> {
    await this.redis.set(driverKey(userId), JSON.stringify(p), "EX", LOCATION_TTL_SEC);
  }

  async getDrivers(userIds: string[]): Promise<Map<string, GpsPoint>> {
    const raw = await this.redis.mget(userIds.map(driverKey));
    return new Map(userIds.flatMap((id, i) => (raw[i] ? [[id, JSON.parse(raw[i]!) as GpsPoint] as const] : [])));
  }

  async close(): Promise<void> {
    await this.redis.quit().catch(() => this.redis.disconnect());
  }
}

/** In-process store for tests and for running without Redis. Set `failing` to simulate an outage. */
export class MemoryGpsStore implements GpsStore {
  last = new Map<string, GpsPoint>();
  drivers = new Map<string, GpsPoint>();
  published: { channel: string; msg: GpsMessage }[] = [];
  failing = false;

  private check() {
    if (this.failing) throw new Error("memory gps store is failing"); // i18n-ignore: internal, test-only store
  }

  async getLast(orderId: string) {
    this.check();
    return this.last.get(orderId) ?? null;
  }

  async setLast(orderId: string, p: GpsPoint) {
    this.check();
    this.last.set(orderId, p);
  }

  async clear(orderId: string) {
    this.check();
    this.last.delete(orderId);
  }

  async publish(orderId: string, msg: GpsMessage) {
    this.check();
    this.published.push({ channel: channel(orderId), msg });
  }

  async setDriver(userId: string, p: GpsPoint) {
    this.check();
    this.drivers.set(userId, p);
  }

  async getDrivers(userIds: string[]) {
    this.check();
    return new Map([...this.drivers].filter(([id]) => userIds.includes(id)));
  }
}

let store: GpsStore = new MemoryGpsStore();

export const setGpsStore = (s: GpsStore) => {
  store = s;
};
export const getGpsStore = () => store;
