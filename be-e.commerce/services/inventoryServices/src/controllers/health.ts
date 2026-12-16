import { pingDb } from "../db/client";
import { redisService } from "../services/redis.service";
import { kafkaConsumerService } from "../services/kafkaConsumer.service";

// Was the Mongo connection state + admin ping; now one `select 1`.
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
    const result = await kafkaConsumerService.ping();
    return result === "PONG";
  } catch {
    return false;
  }
};
