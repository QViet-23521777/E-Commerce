import "dotenv/config";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { pingDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import paymentRoutes from "./routes/payment.routes";
import walletRouter from "./routes/wallet.routes";

const app = new Hono();

app.use("*", async (c, next) => {
  console.log(`${c.req.method} ${c.req.url}`);
  await next();
});

app.route("/api/payments", paymentRoutes);
app.route("/api/wallets", walletRouter);

app.get("/health", async (c) => {
  return c.json({
    // Was always "ok"; now reflects whether Postgres answers.
    status: (await pingDb()) ? "ok" : "error",
    service: "payment-service",
    timestamp: new Date().toISOString(),
  });
});

const port = Number(process.env.PORT || 3005);

runMigrations()
  .then(() => {
    serve({
      fetch: app.fetch.bind(app),
      port,
    });
    console.log(`Payment service is running on http://localhost:${port}`);
  })
  .catch((error) => {
    console.error("Startup error:", error);
    process.exit(1);
  });
