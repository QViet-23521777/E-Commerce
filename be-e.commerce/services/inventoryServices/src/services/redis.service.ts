import Redis from "ioredis";
import { config } from "../config";

class RedisServices {
  private client: Redis;

  constructor() {
    this.client = new Redis(config.redisUrl);
    this.client.on("connect", () =>
      console.log("✅ Redis connected"),
    );
    this.client.on("error", (err) =>
      console.error("❌ Redis error:", err),
    );
  }

  async disconnect(): Promise<void> {
    await this.client.quit();
  }

  async ping(): Promise<string> {
    return await this.client.ping();
  }
}

export const redisService = new RedisServices();
