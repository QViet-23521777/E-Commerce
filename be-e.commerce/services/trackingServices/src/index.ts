import { Hono } from "hono";
import "dotenv/config";
import { serve } from "@hono/node-server";
import { getDb, pingDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { seedHubs } from "./db/seed";
import { config } from "./config";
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

const port = parseInt(String(config.port), 10);

runMigrations()
  .then(() => seedHubs(getDb()))
  .then(() => {
    console.log("Connected to PostgreSQL");
    console.log(`Tracking service is running on http://localhost:${port}`);
    serve({ fetch: app.fetch.bind(app), port });
  })
  .catch((error) => {
    console.error("PostgreSQL startup error:", error);
    process.exit(1);
  });

process.on("SIGTERM", () => process.exit(0));
