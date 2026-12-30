import "dotenv/config";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { getDb, pingDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import paymentRoutes from "./routes/payment.routes";
import walletRouter from "./routes/wallet.routes";
import internalRoutes from "./routes/internal.routes";
import { startOutboxRelay } from "./events/outbox";
import { startTrackingConsumer } from "./events/consumer";

const app = new Hono();

app.use("*", async (c, next) => {
  console.log(`${c.req.method} ${c.req.url}`);
  await next();
});

app.route("/api/payments", paymentRoutes);
app.route("/api/wallets", walletRouter);
app.route("/internal", internalRoutes);

app.get("/health", async (c) => {
  return c.json({
    // Was always "ok"; now reflects whether Postgres answers.
    status: (await pingDb()) ? "ok" : "error",
    service: "payment-service",
    timestamp: new Date().toISOString(),
  });
});

const KAFKA_RETRY_MS = 10_000;
let stopRelay: (() => Promise<void>) | null = null;
let stopConsumer: (() => Promise<void>) | null = null;
let retryTimer: NodeJS.Timeout | null = null;

async function connectConsumer(broker: string): Promise<void> {
  try {
    stopConsumer = await startTrackingConsumer(broker);
    console.log("[payment] consuming tracking-events");
  } catch (err) {
    console.error(`[payment] kafka unavailable, retrying in ${KAFKA_RETRY_MS / 1000}s:`, (err as Error).message);
    retryTimer = setTimeout(() => void connectConsumer(broker), KAFKA_RETRY_MS);
  }
}

const port = Number(process.env.PORT || 3005);

runMigrations()
  .then(() => {
    serve({
      fetch: app.fetch.bind(app),
      port,
    });
    console.log(`Payment service is running on http://localhost:${port}`);
    const broker = process.env.KAFKA_BROKER;
    if (broker) {
      stopRelay = startOutboxRelay(getDb(), broker);
      void connectConsumer(broker);
    } else {
      console.warn("[payment] KAFKA_BROKER is unset; outbox is not relayed and tracking-events are not consumed");
    }
  })
  .catch((error) => {
    console.error("Startup error:", error);
    process.exit(1);
  });

process.on("SIGTERM", async () => {
  if (retryTimer) clearTimeout(retryTimer);
  await stopRelay?.().catch(() => {});
  await stopConsumer?.().catch(() => {});
  process.exit(0);
});
