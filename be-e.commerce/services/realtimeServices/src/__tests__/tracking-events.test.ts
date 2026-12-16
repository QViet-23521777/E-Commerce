import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { createSocketServer } from "../socket/server";
import { parseTrackingEvent, deliverTrackingEvent, TrackingEventMessage } from "../events/tracking";

const SECRET = "test-secret";
const ORIGIN = "http://allowed.test";

let cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.reverse()) await fn();
  cleanups = [];
});

const event = (over: Partial<TrackingEventMessage> = {}): TrackingEventMessage => ({
  eventId: "t1",
  type: "tracking.event",
  orderId: "o1",
  buyerId: "buyer",
  sellerIds: ["seller"],
  scan: "hub_in",
  hubName: "Hub A",
  shipmentStatus: "in_transit",
  eta: "2026-12-10T00:00:00.000Z",
  occurredAt: "2026-12-08T00:00:00.000Z",
  ...over,
});

test("parseTrackingEvent accepts a well-formed event, including empty sellerIds", () => {
  const e = event();
  assert.deepEqual(parseTrackingEvent(JSON.stringify(e)), e);
  assert.deepEqual(parseTrackingEvent(Buffer.from(JSON.stringify(e))), e);
  const none = event({ sellerIds: [] });
  assert.deepEqual(parseTrackingEvent(JSON.stringify(none)), none);
});

test("parseTrackingEvent rejects bad JSON, wrong type, and missing or invalid fields", () => {
  assert.equal(parseTrackingEvent("{not json"), null);
  assert.equal(parseTrackingEvent(null), null);
  assert.equal(parseTrackingEvent(JSON.stringify({ ...event(), type: "other" })), null);
  const { orderId: _o, ...noOrder } = event();
  assert.equal(parseTrackingEvent(JSON.stringify(noOrder)), null);
  assert.equal(parseTrackingEvent(JSON.stringify({ ...event(), buyerId: "" })), null);
  assert.equal(parseTrackingEvent(JSON.stringify({ ...event(), scan: 1 })), null);
  assert.equal(parseTrackingEvent(JSON.stringify({ ...event(), occurredAt: undefined })), null);
  assert.equal(parseTrackingEvent(JSON.stringify({ ...event(), sellerIds: "seller" })), null);
  assert.equal(parseTrackingEvent(JSON.stringify({ ...event(), sellerIds: [1] })), null);
});

test("deliverTrackingEvent reaches buyer and seller once each (buyer also a seller), not bystanders", async () => {
  const server = http.createServer();
  const io = createSocketServer(server, { jwtSecret: SECRET, allowedOrigins: [ORIGIN] });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise<void>((r) => io.close(() => r())));
  const port = (server.address() as AddressInfo).port;

  const clients: Record<string, ClientSocket> = {};
  const got: Record<string, unknown[]> = { buyer: [], seller: [], other: [] };
  for (const id of ["buyer", "seller", "other"]) {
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
    c.on("tracking:event", (p) => got[id].push(p));
    await new Promise<void>((r, j) => {
      c.once("connect", () => r());
      c.once("connect_error", j);
    });
    clients[id] = c;
  }

  deliverTrackingEvent(io, event({ sellerIds: ["seller", "buyer"] }));
  await new Promise((r) => setTimeout(r, 300));

  assert.equal(got.buyer.length, 1);
  assert.equal(got.seller.length, 1);
  assert.equal(got.other.length, 0);
  assert.deepEqual(got.buyer[0], {
    orderId: "o1",
    scan: "hub_in",
    hubName: "Hub A",
    shipmentStatus: "in_transit",
    eta: "2026-12-10T00:00:00.000Z",
    occurredAt: "2026-12-08T00:00:00.000Z",
  });
});
