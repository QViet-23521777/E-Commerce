import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { createSocketServer } from "../socket/server";
import type { ActiveCall } from "../socket/signaling";

const SECRET = "test-secret";
const ORIGIN = "http://allowed.test";

let cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.reverse()) await fn();
  cleanups = [];
});

async function setup(active: Record<string, ActiveCall | undefined>) {
  const server = http.createServer();
  const io = createSocketServer(
    server,
    { jwtSecret: SECRET, allowedOrigins: [ORIGIN] },
    async (id) => active[id] ?? null,
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise<void>((r) => io.close(() => r())));
  const port = (server.address() as AddressInfo).port;
  const connect = async (userId: string): Promise<ClientSocket> => {
    const c = ioClient(`http://127.0.0.1:${port}`, {
      transports: ["websocket"],
      extraHeaders: { origin: ORIGIN },
      auth: { token: jwt.sign({ userId }, SECRET) },
      reconnection: false,
      forceNew: true,
    });
    cleanups.push(() => {
      c.disconnect();
    });
    await new Promise<void>((r) => c.once("connect", () => r()));
    return c;
  };
  return { connect };
}

/** Collects every payload received for an event name. */
function collect(c: ClientSocket, name: string): unknown[] {
  const got: unknown[] = [];
  c.on(name, (p) => got.push(p));
  return got;
}
const settle = () => new Promise((r) => setTimeout(r, 200));

test("offer from callerSocket reaches calleeSocket only; callee's other socket, a third user, no active key and malformed payloads are dropped", async () => {
  const active: Record<string, ActiveCall | undefined> = {};
  const { connect } = await setup(active);
  const caller = await connect("u1");
  const callee = await connect("u2");
  const callee2 = await connect("u2");
  const stranger = await connect("u3");
  active.call1 = { callerId: "u1", calleeId: "u2", callerSocket: caller.id!, calleeSocket: callee.id! };

  const atCallee = collect(callee, "webrtc:offer");
  const atCallee2 = collect(callee2, "webrtc:offer");
  const atCaller = collect(caller, "webrtc:offer");
  const atStranger = collect(stranger, "webrtc:offer");

  caller.emit("webrtc:offer", { callId: "call1", data: { sdp: "x" } });
  await settle();
  assert.deepEqual(atCallee, [{ callId: "call1", data: { sdp: "x" } }]);
  assert.equal(atCallee2.length, 0);
  assert.equal(atStranger.length, 0);

  // callee's other socket (same user, wrong socket id) is dropped
  callee2.emit("webrtc:offer", { callId: "call1", data: "y" });
  // a third user with the right callId is dropped
  stranger.emit("webrtc:offer", { callId: "call1", data: "z" });
  // unknown call: no active key
  caller.emit("webrtc:offer", { callId: "nope", data: "n" });
  // malformed payloads
  caller.emit("webrtc:offer", "str");
  caller.emit("webrtc:offer", { callId: "bad id!", data: 1 });
  await settle();
  assert.equal(atCallee.length, 1);
  assert.equal(atCaller.length, 0);
});

test("callee reaches caller only", async () => {
  const active: Record<string, ActiveCall | undefined> = {};
  const { connect } = await setup(active);
  const caller = await connect("u1");
  const callee = await connect("u2");
  active.c = { callerId: "u1", calleeId: "u2", callerSocket: caller.id!, calleeSocket: callee.id! };
  const atCaller = collect(caller, "webrtc:answer");
  callee.emit("webrtc:answer", { callId: "c", data: "a" });
  await settle();
  assert.deepEqual(atCaller, [{ callId: "c", data: "a" }]);
});

test("ringing call (empty calleeSocket) is dropped", async () => {
  const active: Record<string, ActiveCall | undefined> = {};
  const { connect } = await setup(active);
  const caller = await connect("u1");
  const callee = await connect("u2");
  active.c = { callerId: "u1", calleeId: "u2", callerSocket: caller.id!, calleeSocket: "" };
  const got = collect(callee, "webrtc:offer");
  caller.emit("webrtc:offer", { callId: "c", data: "a" });
  await settle();
  assert.equal(got.length, 0);
});

test("calleeSocket registered as a third user's socket -> offer not delivered to that user", async () => {
  const active: Record<string, ActiveCall | undefined> = {};
  const { connect } = await setup(active);
  const caller = await connect("u1");
  const stranger = await connect("u3");
  active.c = { callerId: "u1", calleeId: "u2", callerSocket: caller.id!, calleeSocket: stranger.id! };
  const got = collect(stranger, "webrtc:offer");
  caller.emit("webrtc:offer", { callId: "c", data: "secret" });
  await settle();
  assert.equal(got.length, 0);
});

test("data over 8 KB is dropped", async () => {
  const active: Record<string, ActiveCall | undefined> = {};
  const { connect } = await setup(active);
  const caller = await connect("u1");
  const callee = await connect("u2");
  active.c = { callerId: "u1", calleeId: "u2", callerSocket: caller.id!, calleeSocket: callee.id! };
  const got = collect(callee, "webrtc:offer");
  caller.emit("webrtc:offer", { callId: "c", data: "x".repeat(8300) });
  caller.emit("webrtc:offer", { callId: "c", data: "ok" });
  await settle();
  assert.deepEqual(got, [{ callId: "c", data: "ok" }]);
});

test("101st ice message in 10 s is dropped", async () => {
  const active: Record<string, ActiveCall | undefined> = {};
  const { connect } = await setup(active);
  const caller = await connect("u1");
  const callee = await connect("u2");
  active.c = { callerId: "u1", calleeId: "u2", callerSocket: caller.id!, calleeSocket: callee.id! };
  const got = collect(callee, "webrtc:ice");
  for (let i = 0; i < 101; i++) caller.emit("webrtc:ice", { callId: "c", data: i });
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(got.length, 100);
});
