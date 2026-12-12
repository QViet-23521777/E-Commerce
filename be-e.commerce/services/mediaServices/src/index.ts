import "dotenv/config";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { closeDb, pingDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { config } from "./config";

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

const port = parseInt(String(config.port), 10);

runMigrations()
  .then(() => {
    console.log("Connected to PostgreSQL");
    console.log(`Media service is running on http://localhost:${port}`);
    serve({ fetch: app.fetch.bind(app), port });
  })
  .catch((error) => {
    console.error("PostgreSQL startup error:", error);
    process.exit(1);
  });

process.on("SIGTERM", async () => {
  await closeDb().catch(() => {});
  process.exit(0);
});
