import { Hono } from "hono";
import "dotenv/config";
import { serve } from "@hono/node-server";
import feedbackRoutes from "./routes/feedback.routes";
import categoryRoutes from "./routes/category.routes";
import sellerBankRoutes from "./routes/sellerBank.routes";
import { seedCategories } from "./services/category.services";
import { pingDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { config } from "./config";

const app = new Hono();

app.use("*", async (c, next) => {
  console.log(`${c.req.method} ${c.req.url}`);
  await next();
});

app.route("/api/support/feedback", feedbackRoutes);
app.route("/api/support/categories", categoryRoutes);
app.route("/api/support/seller", sellerBankRoutes);

app.get("/health", async (c) =>
  c.json({
    service: "Support Service",
    status: (await pingDb()) ? "ok" : "error",
    timestamp: new Date().toISOString(),
  }),
);

const port = parseInt(String(config.port), 10);

runMigrations()
  .then(async () => {
    console.log("Connected to PostgreSQL");
    await seedCategories();
    console.log(`Support service is running on http://localhost:${port}`);
    serve({ fetch: app.fetch.bind(app), port });
  })
  .catch((error) => {
    console.error("PostgreSQL startup error:", error);
    process.exit(1);
  });
