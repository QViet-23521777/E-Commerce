import { Hono } from "hono";
import "dotenv/config";
import { serve } from "@hono/node-server";
import { getDb, pingDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { seedHubs } from "./db/seed";
import { config } from "./config";
import { startOutboxRelay } from "./events/outbox";
import { startOrderConsumer } from "./events/consumer";
import { backfillLastMilePolylines, backfillLinkPolylines, guardedBackfill, startBackfillRetry } from "./geo/backfill";
import trackingRoutes, { internalRoutes } from "./routes/tracking.routes";
import { RedisGpsStore, getGpsStore, setGpsStore } from "./gps/store";
import { clearLastPoint, sweepOldLocations } from "./gps/location";
import { ensureDriverCodes } from "./dispatch/drivers";
import { reconcileDispatches } from "./dispatch/reconcile";
import { startDispatchLoop } from "./dispatch/engine";
import { setOnDelivered } from "./services/shipments";

if (process.env.REDIS_URL) {
  setGpsStore(new RedisGpsStore(process.env.REDIS_URL));
} else {
  console.warn("[tracking] REDIS_URL is unset; GPS points stay in this process and are not pushed to realtime");
}
setOnDelivered(clearLastPoint);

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
let sweepTimer: NodeJS.Timeout | null = null;
let stopBackfill: (() => void) | null = null;
let stopDispatch: (() => Promise<void>) | null = null;

const SWEEP_EVERY_MS = 60 * 60 * 1000;
const backfillAll = async () => {
  const links = await backfillLinkPolylines(getDb());
  const lastMile = await backfillLastMilePolylines(getDb());
  return { stored: links.stored + lastMile.stored, missing: links.missing + lastMile.missing };
};
// An OSRM outage that outlasts the boot retries still gets filled on the hourly sweep.
const guardedBackfillAll = () => guardedBackfill(backfillAll);
const backfillSweep = () =>
  guardedBackfillAll().catch((err) => console.error("[tracking] polyline backfill failed:", (err as Error).message));
const sweep = () =>
  sweepOldLocations()
    .then((n) => n > 0 && console.log(`[tracking] swept ${n} old GPS points`))
    .catch((err) => console.error("[tracking] GPS sweep failed:", (err as Error).message));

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
  .then(async () => {
    // Repairs after a rollback; parcels can still be scanned if one of them fails.
    for (const repair of [reconcileDispatches, ensureDriverCodes]) {
      await repair().catch((err) => console.error(`[tracking] ${repair.name} failed:`, (err as Error).message));
    }
  })
  .then(() => {
    console.log("Connected to PostgreSQL");
    console.log(`Tracking service is running on http://localhost:${port}`);
    serve({ fetch: app.fetch.bind(app), port });
    stopDispatch = startDispatchLoop();
    void sweep();
    sweepTimer = setInterval(() => {
      void sweep();
      if (config.osrmUrl) void backfillSweep();
    }, SWEEP_EVERY_MS);
    if (config.osrmUrl) {
      stopBackfill = startBackfillRetry(guardedBackfillAll);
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
  if (sweepTimer) clearInterval(sweepTimer);
  stopBackfill?.();
  await stopDispatch?.();
  await getGpsStore().close?.().catch(() => {});
  await stopRelay?.().catch(() => {});
  await stopConsumer?.().catch(() => {});
  process.exit(0);
});
