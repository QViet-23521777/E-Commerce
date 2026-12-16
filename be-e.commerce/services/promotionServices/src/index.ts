import "dotenv/config";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { pingDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import promotionRoutes from "./routes/promotion.routes";
import internalRoutes from "./routes/internal.routes";

const app = new Hono();

app.use("*", async (c, next) => {
  console.log(`${c.req.method} ${c.req.url}`);
  await next();
});

app.route("/api/promotions", promotionRoutes);
app.route("/internal", internalRoutes);

app.get("/health", async (c) => {
  return c.json({
    // Was always "ok"; now reflects whether Postgres answers.
    status: (await pingDb()) ? "ok" : "error",
    service: "promotion-service",
    timestamp: new Date().toISOString(),
  });
});

const port = Number(process.env.PORT || 3006);

runMigrations()
  .then(() => {
    serve({
      fetch: app.fetch.bind(app),
      port,
    });
    console.log(`Promotion service is running on http://localhost:${port}`);
  })
  .catch((error) => {
    console.error("Startup error:", error);
    process.exit(1);
  });
