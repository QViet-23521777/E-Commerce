import "dotenv/config";

export type RealtimeConfig = {
  port: number;
  jwtSecret: string;
  allowedOrigins: string[];
  redisUrl: string;
  kafkaBroker: string;
  chatTopic: string;
  trackingTopic: string;
  orderTopic: string;
  mediaTopic: string;
  mediaServiceUrl: string;
  internalSecret: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RealtimeConfig {
  const jwtSecret = env.JWT_SECRET ?? "";
  if (!jwtSecret) throw new Error("JWT_SECRET is required"); // i18n-ignore startup
  const internalSecret = env.INTERNAL_SECRET ?? "";
  if (!internalSecret) {
    console.warn("[realtime] INTERNAL_SECRET is empty: calls to media-service will be rejected (401) and live:join will fail");
  }
  return {
    port: parseInt(env.PORT ?? "3010", 10) || 3010,
    jwtSecret,
    allowedOrigins: (env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean),
    redisUrl: env.REDIS_URL ?? "redis://localhost:6379",
    kafkaBroker: env.KAFKA_BROKER ?? "",
    chatTopic: env.CHAT_TOPIC || "chat-events",
    trackingTopic: env.TRACKING_TOPIC || "tracking-events",
    orderTopic: env.ORDER_TOPIC || "order-events",
    mediaTopic: env.MEDIA_TOPIC || "media-events",
    mediaServiceUrl: env.MEDIA_SERVICE_URL || "http://localhost:3012",
    internalSecret,
  };
}
