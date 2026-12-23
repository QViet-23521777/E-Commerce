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

  // /health check through a dedicated admin client: it asks the cluster for
  // its metadata and never writes into the business topic (A1 — the old ping
  // produced a {"type":"ping"} message on every call).
  async ping(): Promise<string> {
    let timer: NodeJS.Timeout | undefined;
    const admin = this.kafka.admin();
    // kafkajs retries for 10 s+ when the broker is down — cap the wait so
    // /health answers quickly.
    const conn = admin.connect().then(() => admin.describeCluster());
    try {
      await Promise.race([
        conn,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Kafka ping timeout")), PING_TIMEOUT_MS); // i18n-ignore health check, logged only
        }),
      ]);
      return "PONG";
    } catch (error) {
      console.error("Kafka ping error:", error);
      throw error;
    } finally {
      clearTimeout(timer);
      // Close only once connect has settled: disconnecting while it is still
      // pending would leave a connection that completes late open.
      void conn
        .catch(() => {})
        .finally(() => admin.disconnect().catch(() => {}));
    }
  }
}

export const kafkaService = new KafkaService();
