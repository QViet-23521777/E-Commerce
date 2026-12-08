import { Hono } from "hono";
import "dotenv/config";
import { serve } from "@hono/node-server";
import { getDb, pingDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { seedHubs } from "./db/seed";
import { config } from "./config";
import { startOutboxRelay } from "./events/outbox";
import { startOrderConsumer } from "./events/consumer";
import { backfillLinkPolylines } from "./geo/backfill";
import trackingRoutes, { internalRoutes } from "./routes/tracking.routes";

const app = new Hono();

app.use("*", async (c, next) => {
  console.log(`${c.req.method} ${c.req.url}`);
  await next();
});

app.get("/health", async (c) =>
  c.json({
    service: "Tracking Service",
    status: (await pingDb()) ? "ok" : "error",
    timestamp: new Date().toISOString(),
  }),
);

app.route("/api/tracking", trackingRoutes);
app.route("/internal", internalRoutes);

const KAFKA_RETRY_MS = 10_000;
let stopRelay: (() => Promise<void>) | null = null;
let stopConsumer: (() => Promise<void>) | null = null;
let retryTimer: NodeJS.Timeout | null = null;

async function connectConsumer(broker: string): Promise<void> {
  try {
    stopConsumer = await startOrderConsumer(broker);
    console.log("[tracking] consuming order-events");
  } catch (err) {
    console.error(`[tracking] kafka unavailable, retrying in ${KAFKA_RETRY_MS / 1000}s:`, (err as Error).message);
    retryTimer = setTimeout(() => void connectConsumer(broker), KAFKA_RETRY_MS);
  }
}

const port = parseInt(String(config.port), 10);

runMigrations()
  .then(() => seedHubs(getDb()))
  .then(() => {
    console.log("Connected to PostgreSQL");
    console.log(`Tracking service is running on http://localhost:${port}`);
    serve({ fetch: app.fetch.bind(app), port });
    if (config.osrmUrl) {
      void backfillLinkPolylines(getDb())
        .then((n) => console.log(`[tracking] stored ${n} road polylines`))
        .catch((err) => console.error("[tracking] polyline backfill failed:", err));
    }
    const broker = process.env.KAFKA_BROKER;
    if (broker) {
      stopRelay = startOutboxRelay(getDb(), broker);
      void connectConsumer(broker);
    } else {
      console.warn("[tracking] KAFKA_BROKER is unset; outbox is not relayed and order-events are not consumed");
    }
  })
  .catch((error) => {
    console.error("PostgreSQL startup error:", error);
    process.exit(1);
  });

process.on("SIGTERM", async () => {
  if (retryTimer) clearTimeout(retryTimer);
  await stopRelay?.().catch(() => {});
  await stopConsumer?.().catch(() => {});
  process.exit(0);
});
