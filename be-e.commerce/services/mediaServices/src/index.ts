import "dotenv/config";
import { serve } from "@hono/node-server";
import { closeDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { config } from "./config";
import { app } from "./app";
import { RedisViewerCount, setViewerCount } from "./live/store";
import { RedisHostKeys, setHostKeys } from "./live/hostKeys";
import { startLiveSweep } from "./live/sweeper";
import { RedisCallKeys, setCallKeys } from "./calls/store";
import { startSweeps } from "./calls/sweeper";
import { disconnectMediaEvents } from "./events/producer";

if (process.env.REDIS_URL) {
  setCallKeys(new RedisCallKeys(process.env.REDIS_URL));
  setViewerCount(new RedisViewerCount(process.env.REDIS_URL));
  setHostKeys(new RedisHostKeys(process.env.REDIS_URL));
} else {
  console.warn("[media] REDIS_URL is unset; call keys stay in this process (single instance only)");
}
if (!process.env.KAFKA_BROKER) {
  console.warn("[media] KAFKA_BROKER is unset; call events are not published");
}

let stopSweeps: (() => void) | null = null;

const port = parseInt(String(config.port), 10);

runMigrations()
  .then(() => {
    console.log("Connected to PostgreSQL");
    console.log(`Media service is running on http://localhost:${port}`);
    serve({ fetch: app.fetch.bind(app), port });
    const stopCalls = startSweeps();
    const stopLive = startLiveSweep();
    stopSweeps = () => {
      stopCalls();
      stopLive();
    };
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
