import { pingDb } from "../db/client";
import { redisService } from "../services/redis.service";
import { kafkaService } from "../services/kafka.service";

// `select 1` against Postgres; false (never throws) when the DB is down.
export const checkDatabaseHealth = (): Promise<boolean> => pingDb();

export const checkRedisHealth = async (): Promise<boolean> => {
  try {
    const result = await redisService.ping();
    return result === "PONG";
  } catch {
    return false;
  }
};

export const checkKafkaHealth = async (): Promise<boolean> => {
  try {
    const result = await kafkaService.ping();
    return result === "PONG";
  } catch {
    return false;
  }
};
