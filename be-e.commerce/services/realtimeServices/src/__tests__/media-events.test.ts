import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { createSocketServer } from "../socket/server";
import { parseMediaEvent, deliverMediaEvent, MediaEvent } from "../events/media";

const SECRET = "test-secret";
const ORIGIN = "http://allowed.test";

let cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.reverse()) await fn();
  cleanups = [];
});

const event = (over: Partial<MediaEvent> = {}): MediaEvent => ({
  eventId: "e1",
  type: "call.ringing",
  callId: "call1",
  conversationId: "c1",
  callerId: "u1",
  calleeId: "u2",
  callerName: "An",
  calleeName: "Binh",
  status: "ringing",
  durationSec: null,
  at: "2026-12-12T00:00:00.000Z",
  ...over,
});

async function setup() {
  const server = http.createServer();
  const io = createSocketServer(server, { jwtSecret: SECRET, allowedOrigins: [ORIGIN] });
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
  return { io, connect };
}

const next = (c: ClientSocket, name: string) =>
  new Promise<unknown>((resolve) => c.once(name, resolve));

test("parseMediaEvent accepts valid events and rejects invalid ones", () => {
  const e = event();
  assert.deepEqual(parseMediaEvent(JSON.stringify(e)), e);
  assert.equal(parseMediaEvent("{nope"), null);
  assert.equal(parseMediaEvent(null), null);
  assert.equal(parseMediaEvent(JSON.stringify({ ...e, type: "call.weird" })), null);
  assert.equal(parseMediaEvent(JSON.stringify({ ...e, callId: "" })), null);
});

test("call.ringing -> callee gets call:incoming, caller gets call:ringing", async () => {
  const { io, connect } = await setup();
  const caller = await connect("u1");
  const callee = await connect("u2");
  const incoming = next(callee, "call:incoming");
  const ringing = next(caller, "call:ringing");
  deliverMediaEvent(io, event());
  assert.deepEqual(await incoming, { callId: "call1", conversationId: "c1", callerId: "u1", callerName: "An" });
  assert.deepEqual(await ringing, { callId: "call1", conversationId: "c1", calleeId: "u2", calleeName: "Binh" });
});

test("call.accepted -> both get call:accepted with socket ids", async () => {
  const { io, connect } = await setup();
  const caller = await connect("u1");
  const callee = await connect("u2");
  const a = next(caller, "call:accepted");
  const b = next(callee, "call:accepted");
  deliverMediaEvent(io, event({ type: "call.accepted", callerSocket: "s1", calleeSocket: "s2", status: "accepted" }));
  const want = { callId: "call1", callerSocket: "s1", calleeSocket: "s2" };
  assert.deepEqual(await a, want);
  assert.deepEqual(await b, want);
});

test("call.ended -> both get call:ended with status", async () => {
  const { io, connect } = await setup();
  const caller = await connect("u1");
  const callee = await connect("u2");
  const a = next(caller, "call:ended");
  const b = next(callee, "call:ended");
  deliverMediaEvent(io, event({ type: "call.ended", status: "ended", durationSec: 5 }));
  assert.deepEqual(await a, { callId: "call1", status: "ended" });
  assert.deepEqual(await b, { callId: "call1", status: "ended" });
});

test("invalid media event is skipped", () => {
  assert.equal(parseMediaEvent(JSON.stringify({ type: "call.ended" })), null);
});
