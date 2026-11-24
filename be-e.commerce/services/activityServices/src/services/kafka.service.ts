import { Kafka, Producer, logLevel } from "kafkajs";
import { config } from "../config";

const PING_TIMEOUT_MS = 3000;

interface ActivityPayload {
  userId: string;
  events: unknown[];
  totalEvents: number;
  timestamp: Date;
}

class KafkaService {
  private kafka: Kafka;
  private producer: Producer;
  private connected = false;

  constructor() {
    this.kafka = new Kafka({
      clientId: "activity-service",
      brokers: [config.kafkaBroker],
      logLevel: logLevel.WARN,
    });
    this.producer = this.kafka.producer();
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    await this.producer.connect();
    this.connected = true;
    console.log("✅ Kafka producer connected");
  }

  async publishActivity(activity: ActivityPayload): Promise<void> {
    if (!this.connected) await this.connect();
    await this.producer.send({
      topic: config.kafkaTopic,
      messages: [{ key: activity.userId, value: JSON.stringify(activity) }],
    });
  }

  async disconnect(): Promise<void> {
    await this.producer.disconnect();
    this.connected = false;
  }

  async ping(): Promise<string> {
    let timer: NodeJS.Timeout | undefined;
    try {
      // The producer is only connected lazily by publishActivity, so connect
      // here too. kafkajs retries for 10 s+ when the broker is down — cap it so
      // /health answers quickly. A JSON payload without userId is skipped
      // quietly by the inventory consumer.
      await Promise.race([
        (async () => {
          if (!this.connected) await this.connect();
          await this.producer.send({
            topic: config.kafkaTopic,
            messages: [{ key: "ping", value: JSON.stringify({ type: "ping" }) }],
          });
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Kafka ping timeout")), PING_TIMEOUT_MS);
        }),
      ]);
      return "PONG";
    } catch (error) {
      console.error("Kafka ping error:", error);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const kafkaService = new KafkaService();
