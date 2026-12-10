import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { createSocketServer } from "../socket/server";
import { deliverOrderPlaced, OrderPlacedMessage, parseOrderPlaced } from "../events/order";
import { loadConfig } from "../config";

const SECRET = "test-secret";
const ORIGIN = "http://allowed.test";

let cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.reverse()) await fn();
  cleanups = [];
});

const event = (over: Partial<OrderPlacedMessage> = {}): OrderPlacedMessage => ({
  eventId: "e1",
  type: "order.placed",
  orderId: "o1",
  buyerId: "buyer",
  sellerIds: ["s1", "s2"],
  amount: 60000,
  occurredAt: "2026-12-10T00:00:00.000Z",
  ...over,
});

test("orderTopic defaults to order-events and follows ORDER_TOPIC", () => {
  assert.equal(loadConfig({ JWT_SECRET: "x" }).orderTopic, "order-events");
  assert.equal(loadConfig({ JWT_SECRET: "x", ORDER_TOPIC: "orders2" }).orderTopic, "orders2");
});

test("parseOrderPlaced accepts order.placed and ignores everything else", () => {
  assert.deepEqual(parseOrderPlaced(JSON.stringify(event())), event());
  assert.equal(parseOrderPlaced(null), null);
  assert.equal(parseOrderPlaced("{bad"), null);
  // order.processing shares the topic: it is not a new order.
  assert.equal(parseOrderPlaced(JSON.stringify({ ...event(), type: "order.processing" })), null);
  assert.equal(parseOrderPlaced(JSON.stringify({ ...event(), orderId: "" })), null);
  assert.equal(parseOrderPlaced(JSON.stringify({ ...event(), sellerIds: "s1" })), null);
  assert.equal(parseOrderPlaced(JSON.stringify({ ...event(), sellerIds: [] })), null);
});

test("deliverOrderPlaced reaches each seller once, not the buyer or bystanders", async () => {
  const server = http.createServer();
  const io = createSocketServer(server, { jwtSecret: SECRET, allowedOrigins: [ORIGIN] });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise<void>((r) => io.close(() => r())));
  const port = (server.address() as AddressInfo).port;

  const got: Record<string, unknown[]> = { s1: [], s2: [], buyer: [], other: [] };
  for (const id of Object.keys(got)) {
    const c: ClientSocket = ioClient(`http://127.0.0.1:${port}`, {
      transports: ["websocket"],
      extraHeaders: { origin: ORIGIN },
      auth: { token: jwt.sign({ userId: id }, SECRET) },
      reconnection: false,
      forceNew: true,
    });
    cleanups.push(() => {
      c.disconnect();
    });
    c.on("order:new", (p) => got[id].push(p));
    await new Promise<void>((r, j) => {
      c.once("connect", () => r());
      c.once("connect_error", j);
    });
  }

  deliverOrderPlaced(io, event({ sellerIds: ["s1", "s2", "s1"] }));
  await new Promise((r) => setTimeout(r, 300));

  assert.equal(got.s1.length, 1);
  assert.equal(got.s2.length, 1);
  assert.equal(got.buyer.length, 0);
  assert.equal(got.other.length, 0);
  assert.deepEqual(got.s1[0], { orderId: "o1", amount: 60000, occurredAt: "2026-12-10T00:00:00.000Z" });
});
