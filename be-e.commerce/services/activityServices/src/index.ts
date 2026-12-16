import { Hono } from "hono";
import "dotenv/config";
import { serve } from "@hono/node-server";
import { runMigrations } from "./db/migrate";
import activityRoutes from "./routes/activity.routes";
import internalRoutes from "./routes/internal.routes";
import {
  checkDatabaseHealth,
  checkRedisHealth,
  checkKafkaHealth,
} from "./controllers/health";
import { openapiSpec } from "./openapi";
import { swaggerHtml } from "./utils/swaggerHtml";
const app = new Hono();

app.use("*", async (c, next) => {
  console.log(`${c.req.method} ${c.req.url}`);
  await next();
});

app.route("/api/activities", activityRoutes);
app.route("/internal", internalRoutes);
app.get("/openapi.json", (c) => c.json(openapiSpec));
app.get("/docs", (c) =>
  c.html(swaggerHtml("Activity Service API Docs", "/openapi.json")),
);

app.get("/health", async (c) => {
  const [isDatabaseHealthy, isRedisHealthy, isKafkaHealthy] = await Promise.all(
    [checkDatabaseHealth(), checkRedisHealth(), checkKafkaHealth()],
  );

  const status =
    isDatabaseHealthy && isRedisHealthy && isKafkaHealthy ? "ok" : "error";

  return c.json({
    service: "Activity Service",
    status,
    timestamp: new Date().toISOString(),
    checks: {
      database: isDatabaseHealthy,
      redis: isRedisHealthy,
      kafka: isKafkaHealthy,
    },
  });
});

const port = parseInt(process.env.PORT || "3004");

runMigrations()
  .then(() => {
    serve({ fetch: app.fetch.bind(app), port });
    console.log(`Activity service is running on http://localhost:${port}`);
  })
  .catch((error) => {
    console.error("Startup error:", error);
    process.exit(1);
  });
