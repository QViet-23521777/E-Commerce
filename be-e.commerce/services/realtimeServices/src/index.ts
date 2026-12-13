import type http from "node:http";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import Redis from "ioredis";
import { createAdapter } from "@socket.io/redis-adapter";
import { loadConfig } from "./config";
import { httpLiveDeps, redisViewerCache } from "./live/deps";
import { redisChatRateLimiter } from "./live/rateLimit";
import { createSocketServer } from "./socket/server";
import type { ActiveCall } from "./socket/signaling";
import { startEventConsumer } from "./events/consumer";
import { parseGpsMessage, deliverGps } from "./events/gps";

const KAFKA_RETRY_MS = 10_000;

const cfg = loadConfig();

const app = new Hono();

app.get("/health", (c) =>
  c.json({ service: "Realtime Service", status: "ok", timestamp: new Date().toISOString() }),
);

const server = serve({ fetch: app.fetch.bind(app), port: cfg.port }) as http.Server;
const pub = new Redis(cfg.redisUrl);

/** The active-call record media-service keeps in Redis; null when missing or unreadable. */
async function getActive(callId: string) {
  const raw = await pub.get(`call:active:${callId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ActiveCall;
  } catch {
    return null;
  }
}

const io = createSocketServer(server, cfg, getActive, {
  deps: httpLiveDeps(cfg, redisViewerCache(pub), redisChatRateLimiter(pub)),
});

const sub = pub.duplicate();
pub.on("error", (err) => console.error("[realtime] redis pub:", err.message));
sub.on("error", (err) => console.error("[realtime] redis sub:", err.message));
io.adapter(createAdapter(pub, sub));

// Shipper GPS from tracking-service; a subscriber connection can't run other commands, so it gets its own.
const gpsSub = new Redis(cfg.redisUrl);
gpsSub.on("error", (err) => console.error("[realtime] redis gps:", err.message));
gpsSub.on("pmessage", (_pattern, _channel, raw) => {
  const m = parseGpsMessage(raw);
  if (m) deliverGps(io, m);
});
gpsSub.psubscribe("gps:*").catch((err) => console.error("[realtime] gps subscribe failed:", (err as Error).message));

let stopConsumer: (() => Promise<void>) | null = null;
let retryTimer: NodeJS.Timeout | null = null;

async function connectKafka(): Promise<void> {
  if (!cfg.kafkaBroker) {
    console.warn("[realtime] KAFKA_BROKER is unset; events are not consumed");
    return;
  }
  try {
    stopConsumer = await startEventConsumer(io, cfg);
    console.log(`[realtime] consuming ${cfg.chatTopic}, ${cfg.trackingTopic}, ${cfg.orderTopic}, ${cfg.mediaTopic}`);
  } catch (err) {
    console.error(`[realtime] kafka unavailable, retrying in ${KAFKA_RETRY_MS / 1000}s:`, (err as Error).message);
    retryTimer = setTimeout(connectKafka, KAFKA_RETRY_MS);
  }
}

void connectKafka();
console.log(`Realtime service is running on http://localhost:${cfg.port}`);

process.on("SIGTERM", async () => {
  if (retryTimer) clearTimeout(retryTimer);
  await stopConsumer?.().catch(() => {});
  io.close();
  await Promise.allSettled([pub.quit(), sub.quit(), gpsSub.quit()]);
  process.exit(0);
});
