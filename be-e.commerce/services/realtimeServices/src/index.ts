import type http from "node:http";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { loadConfig } from "./config";
import { createSocketServer } from "./socket/server";

const cfg = loadConfig();

const app = new Hono();

app.get("/health", (c) =>
  c.json({ service: "Realtime Service", status: "ok", timestamp: new Date().toISOString() }),
);

const server = serve({ fetch: app.fetch.bind(app), port: cfg.port }) as http.Server;
createSocketServer(server, cfg);
console.log(`Realtime service is running on http://localhost:${cfg.port}`);
