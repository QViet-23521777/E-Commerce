import { Hono } from "hono";
import { pingDb } from "./db/client";
import mediaRoutes from "./routes/media.routes";
import liveRoutes, { liveInternalRoutes } from "./routes/live.routes";

export const app = new Hono();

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
app.route("/api/media", liveRoutes);
app.route("/internal/live", liveInternalRoutes);
