import { Kafka, Consumer, logLevel } from "kafkajs";
import { config } from "../config";
import { redisService } from "./redis.service";

const PING_TIMEOUT_MS = 3000;

const ACTIVITY_WEIGHT = {
  view: 1,
  search: 2,
  click: 3,
  buy: 5,
};

class KafkaConsumerService {
  private kafka: Kafka;
  private consumer: Consumer;
  // Health-check only: no retries and a short connect timeout, so a ping that
  // loses the race cannot keep retrying (and leave a socket open) afterwards.
  private pingKafka: Kafka;
  private connected = false;

  constructor() {
    this.kafka = new Kafka({
      clientId: "inventory-service",
      brokers: [config.kafkaBroker],
      logLevel: logLevel.WARN,
    });
    this.consumer = this.kafka.consumer({
      groupId: "inventory-group",
    });
    this.pingKafka = new Kafka({
      clientId: "inventory-service-health",
      brokers: [config.kafkaBroker],
      logLevel: logLevel.NOTHING,
      retry: { retries: 0 },
      connectionTimeout: 2000,
    });
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    await this.consumer.connect();
    this.connected = true;
    await this.consumer.subscribe({
      topic: config.kafkaTopic,
      fromBeginning: false,
    });

    await this.consumer.run({
      eachMessage: async ({ message }) => {
        try {
          const batch = JSON.parse(message.value?.toString() || "{}");
          const { userId, events, totalEvents } = batch;

          if (!userId || !events || !Array.isArray(events)) return;

          console.log(`📦 Nhận batch ${totalEvents} events từ user: ${userId}`);
        } catch (error) {
          console.error("❌ Kafka message error:", error);
        }
      },
    });

    console.log("✅ Kafka consumer connected");
  }

  async disconnect(): Promise<void> {
    if (!this.connected) return;
    await this.consumer.disconnect();
    this.connected = false;
  }

  // Was consumer.subscribe(), which kafkajs refuses while the consumer runs
  // ("Cannot subscribe to topic while consumer is running") → /health always
  // reported kafka:false. Ask the cluster for its metadata instead.
  async ping(): Promise<string> {
    const admin = this.pingKafka.admin();
    let timer: NodeJS.Timeout | undefined;
    const conn = admin.connect().then(() => admin.describeCluster());
    try {
      await Promise.race([
        conn,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Kafka ping timeout")), PING_TIMEOUT_MS);
        }),
      ]);
      return "PONG";
    } catch (error) {
      console.error("Kafka ping error:", (error as Error).message);
      throw error;
    } finally {
      clearTimeout(timer);
      // Close only once connect has settled: disconnecting while it is still
      // pending left a connection that completes late open (I2).
      void conn
        .catch(() => {})
        .finally(() => admin.disconnect().catch(() => {}));
    }
  }
}

export const kafkaConsumerService = new KafkaConsumerService();
