import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { Server } from "socket.io";
import { createSocketServer } from "../socket/server";
import { DispatchEventMessage, deliverDispatchEvent, parseDispatchEvent } from "../events/dispatch";
import { handleTrackingTopic } from "../events/consumer";

const SECRET = "test-secret";
const ORIGIN = "http://allowed.test";
let cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.reverse()) await fn();
  cleanups = [];
});

const event = (over: Partial<DispatchEventMessage> = {}): DispatchEventMessage => ({
  eventId: "e1",
  type: "dispatch.event",
  kind: "offer_sent",
  dispatchId: "d1",
  recipients: ["driver", "staff"],
  occurredAt: "2026-12-16T10:00:00.000Z",
  ...over,
});

const liveCalls: string[] = [];
const start = async (): Promise<{ io: Server; port: number }> => {
  const server = http.createServer();
  const io = createSocketServer(
    server,
    { jwtSecret: SECRET, allowedOrigins: [ORIGIN] },
    async () => ({ callerId: "a", calleeId: "b", callerSocket: "x", calleeSocket: "y" }) as any,
    {
      deps: {
        status: async (id: string) => {
          liveCalls.push(id);
          return { status: "live", sellerId: "s" };
        },
        history: async () => [],
      } as any,
    },
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise<void>((r) => io.close(() => r())));
  return { io, port: (server.address() as AddressInfo).port };
};
const join = async (port: number, userId: string, role: string): Promise<ClientSocket> => {
  const c = ioClient(`http://127.0.0.1:${port}`, {
    transports: ["websocket"],
    extraHeaders: { origin: ORIGIN },
    auth: { token: jwt.sign({ userId, role }, SECRET) },
    reconnection: false,
    forceNew: true,
  });
  cleanups.push(() => void c.disconnect());
  await new Promise<void>((resolve, reject) => {
    c.once("connect", () => resolve());
    c.once("connect_error", reject);
  });
  return c;
};
const roomsOf = (io: Server, userId: string) => {
  const s = [...io.sockets.sockets.values()].find((x) => x.data.userId === userId)!;
  return [...s.rooms].filter((r) => r !== s.id).sort();
};
const settle = () => new Promise((r) => setTimeout(r, 100));

test("hub staff and shippers connect and join only their own room", async () => {
  const { io, port } = await start();
  for (const role of ["hub_staff", "shipper"]) {
    await join(port, role, role);
    assert.deepEqual(roomsOf(io, role), [`user:${role}`]);
  }
});

test("staff sockets cannot signal calls, join a live room or chat in one", async () => {
  const { io, port } = await start();
  const c = await join(port, "driver", "shipper");
  liveCalls.length = 0;
  c.emit("live:join", { sessionId: "live1" });
  c.emit("live:chat", { text: "hi" });
  c.emit("webrtc:offer", { callId: "c1", sdp: "x" });
  await settle();
  assert.deepEqual(liveCalls, []);
  assert.deepEqual(roomsOf(io, "driver"), ["user:driver"]);
  const s = [...io.sockets.sockets.values()][0];
  for (const e of ["live:join", "live:chat", "webrtc:offer", "webrtc:answer", "webrtc:ice"]) {
    assert.equal(s.listenerCount(e), 0, e);
  }
});

test("admin and superadmin join role:admin; buyers and sellers do not", async () => {
  const { io, port } = await start();
  for (const role of ["admin", "superadmin", "user", "seller"]) await join(port, role, role);
  assert.deepEqual(roomsOf(io, "admin"), ["role:admin", "user:admin"]);
  assert.deepEqual(roomsOf(io, "superadmin"), ["role:admin", "user:superadmin"]);
  assert.deepEqual(roomsOf(io, "user"), ["user:user"]);
  assert.deepEqual(roomsOf(io, "seller"), ["user:seller"]);
});

test("dispatch:changed reaches recipients and admins once, carries no recipient ids", async () => {
  const { io, port } = await start();
  const got: Record<string, unknown[]> = {};
  for (const [id, role] of [["driver", "shipper"], ["staff", "hub_staff"], ["boss", "admin"], ["other", "shipper"], ["buyer", "user"]]) {
    const c = await join(port, id, role);
    got[id] = [];
    c.on("dispatch:changed", (p) => got[id].push(p));
  }
  deliverDispatchEvent(io, event({ recipients: ["driver", "staff", "boss"] }));
  await settle();
  const sent = [{ kind: "offer_sent", dispatchId: "d1" }];
  assert.deepEqual(got, { driver: sent, staff: sent, boss: sent, other: [], buyer: [] });
});

test("parseDispatchEvent accepts a null dispatch and rejects anything malformed", () => {
  const ok = event({ dispatchId: null, recipients: [] });
  assert.deepEqual(parseDispatchEvent(JSON.stringify(ok)), ok);
  for (const bad of [null, "{", JSON.stringify({ ...event(), type: "tracking.event" }), JSON.stringify({ ...event(), kind: 1 }), JSON.stringify({ ...event(), recipients: "x" }), JSON.stringify({ ...event(), recipients: [1] })]) {
    assert.equal(parseDispatchEvent(bad), null);
  }
});

test("a dispatch event is not logged as an invalid tracking event", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const emitted: unknown[][] = [];
  const io = { to: () => ({ emit: (...a: unknown[]) => emitted.push(a) }) } as unknown as Server;
  handleTrackingTopic(io, Buffer.from(JSON.stringify(event())));
  assert.equal(emitted[0][0], "dispatch:changed");
  assert.equal(warn.mock.callCount(), 0);
  handleTrackingTopic(io, Buffer.from("{}"));
  assert.equal(warn.mock.callCount(), 1);
});
