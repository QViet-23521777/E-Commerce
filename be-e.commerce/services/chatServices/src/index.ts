import { Hono } from "hono";
import "dotenv/config";
import { serve } from "@hono/node-server";
import chatRoutes from "./routes/chat.routes";
import { pingDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { config } from "./config";
import { disconnectChatEvents } from "./events/publisher";

const app = new Hono();

app.use("*", async (c, next) => {
  console.log(`${c.req.method} ${c.req.url}`);
  await next();
});

app.route("/api/chat", chatRoutes);

app.get("/health", async (c) =>
  c.json({
    service: "Chat Service",
    status: (await pingDb()) ? "ok" : "error",
    timestamp: new Date().toISOString(),
  }),
);

const port = parseInt(String(config.port), 10);

runMigrations()
  .then(() => {
    console.log("Connected to PostgreSQL");
    console.log(`Chat service is running on http://localhost:${port}`);
    serve({ fetch: app.fetch.bind(app), port });
  })
  .catch((error) => {
    console.error("PostgreSQL startup error:", error);
    process.exit(1);
  });

process.on("SIGTERM", async () => {
  await disconnectChatEvents().catch(() => {});
  process.exit(0);
});
