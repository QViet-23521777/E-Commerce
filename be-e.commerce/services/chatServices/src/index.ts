import { Hono } from "hono";
import "dotenv/config";
import { serve } from "@hono/node-server";
import chatRoutes from "./routes/chat.routes";
import { pingDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { config } from "./config";
import internalRoutes from "./routes/internal.routes";
import { disconnectChatEvents } from "./events/publisher";
import { startMediaConsumer } from "./events/consumer";

const app = new Hono();

app.use("*", async (c, next) => {
  console.log(`${c.req.method} ${c.req.url}`);
  await next();
});

app.route("/api/chat", chatRoutes);
app.route("/internal", internalRoutes);

app.get("/health", async (c) =>
  c.json({
    service: "Chat Service",
    status: (await pingDb()) ? "ok" : "error",
    timestamp: new Date().toISOString(),
  }),
);

const KAFKA_RETRY_MS = 10_000;
let stopConsumer: (() => Promise<void>) | null = null;
let retryTimer: NodeJS.Timeout | null = null;

async function connectConsumer(broker: string): Promise<void> {
  try {
    stopConsumer = await startMediaConsumer(broker);
    console.log("[chat] consuming media-events");
  } catch (err) {
    console.error(`[chat] kafka unavailable, retrying in ${KAFKA_RETRY_MS / 1000}s:`, (err as Error).message);
    retryTimer = setTimeout(() => void connectConsumer(broker), KAFKA_RETRY_MS);
  }
}

const port = parseInt(String(config.port), 10);

runMigrations()
  .then(() => {
    console.log("Connected to PostgreSQL");
    console.log(`Chat service is running on http://localhost:${port}`);
    serve({ fetch: app.fetch.bind(app), port });
    const broker = process.env.KAFKA_BROKER;
    if (broker) void connectConsumer(broker);
    else console.warn("[chat] KAFKA_BROKER is unset; media-events are not consumed");
  })
  .catch((error) => {
    console.error("PostgreSQL startup error:", error);
    process.exit(1);
  });

process.on("SIGTERM", async () => {
  if (retryTimer) clearTimeout(retryTimer);
  await stopConsumer?.().catch(() => {});
  await disconnectChatEvents().catch(() => {});
  process.exit(0);
});
