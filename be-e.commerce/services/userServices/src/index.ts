// index.ts
import "dotenv/config";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import userRoutes from "./routes/userRoutes";
import { pingDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import adminRoutes from "./routes/admin.routes";
import sellerRoutes from "./routes/seller.routes";
import actionPermission from "./routes/action.permission.routes";
const app = new Hono();

app.use("*", async (c, next) => {
  console.log(`${c.req.method} ${c.req.url}`);
  await next();
});

app.route("/api/users", userRoutes);
app.route("/api/admin", adminRoutes);
app.route("/api/sellers", sellerRoutes);
app.route("/api/permissions", actionPermission);

app.get("/health", async (c) => {
  return c.json({
    service: "User Service",
    // Was always "ok"; now reflects whether Postgres answers.
    status: (await pingDb()) ? "ok" : "error",
    timestamp: new Date().toISOString(),
  });
});

const port = parseInt(process.env.PORT || "3001");

runMigrations()
  .then(() => {
    serve({ fetch: app.fetch.bind(app), port });
    console.log(`User service is running on http://localhost:${port}`);
  })
  .catch((error) => {
    console.error("Startup error:", error);
    process.exit(1);
  });
