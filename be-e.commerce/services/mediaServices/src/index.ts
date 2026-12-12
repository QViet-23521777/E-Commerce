import "dotenv/config";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { closeDb, pingDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { config } from "./config";
import mediaRoutes from "./routes/media.routes";
import { RedisCallKeys, setCallKeys } from "./calls/store";
import { startSweeps } from "./calls/sweeper";
import { disconnectMediaEvents } from "./calls/publisher";

if (process.env.REDIS_URL) {
  setCallKeys(new RedisCallKeys(process.env.REDIS_URL));
} else {
  console.warn("[media] REDIS_URL is unset; call keys stay in this process (single instance only)");
}
if (!process.env.KAFKA_BROKER) {
  console.warn("[media] KAFKA_BROKER is unset; call events are not published");
}

const app = new Hono();

app.use("*", async (c, next) => {
  console.log(`${c.req.method} ${c.req.url}`);
  await next();
});

app.get("/health", async (c) =>
  c.json({
    service: "Media Service",
    status: (await pingDb()) ? "ok" : "error",
    timestamp: new Date().toISOString(),
  }),
);

app.route("/api/media", mediaRoutes);

let stopSweeps: (() => void) | null = null;

const port = parseInt(String(config.port), 10);

runMigrations()
  .then(() => {
    console.log("Connected to PostgreSQL");
    console.log(`Media service is running on http://localhost:${port}`);
    serve({ fetch: app.fetch.bind(app), port });
    stopSweeps = startSweeps();
  })
  .catch((error) => {
    console.error("PostgreSQL startup error:", error);
    process.exit(1);
  });

process.on("SIGTERM", async () => {
  stopSweeps?.();
  await disconnectMediaEvents().catch(() => {});
  await closeDb().catch(() => {});
  process.exit(0);
});
