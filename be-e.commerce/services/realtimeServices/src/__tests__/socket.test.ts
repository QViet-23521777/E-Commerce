import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { Server } from "socket.io";
import { createSocketServer } from "../socket/server";

const SECRET = "test-secret";
const ALLOWED = "http://allowed.test";

let cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.reverse()) await fn();
  cleanups = [];
});

async function startServer(): Promise<{ io: Server; port: number }> {
  const server = http.createServer();
  const io = createSocketServer(server, { jwtSecret: SECRET, allowedOrigins: [ALLOWED] });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise<void>((r) => io.close(() => r())));
  return { io, port: (server.address() as AddressInfo).port };
}

function connect(port: number, token: unknown, origin = ALLOWED): ClientSocket {
  const client = ioClient(`http://127.0.0.1:${port}`, {
    transports: ["websocket"],
    extraHeaders: { origin },
    auth: token === undefined ? {} : { token },
    reconnection: false,
    forceNew: true,
  });
  cleanups.push(() => {
    client.disconnect();
  });
  return client;
}

function outcome(client: ClientSocket): Promise<{ ok: true } | { ok: false; message: string }> {
  return new Promise((resolve) => {
    client.once("connect", () => resolve({ ok: true }));
    client.once("connect_error", (err) => resolve({ ok: false, message: err.message }));
  });
}

const sign = (payload: object, opts: jwt.SignOptions = {}, secret = SECRET) =>
  jwt.sign(payload, secret, opts);

test("a valid token connects and joins user:<id>", async () => {
  const { io, port } = await startServer();
  const res = await outcome(connect(port, sign({ userId: "u1", email: "a@b.c" })));
  assert.deepEqual(res, { ok: true });
  const sockets = await io.in("user:u1").fetchSockets();
  assert.equal(sockets.length, 1);
});

for (const role of ["hub_staff", "shipper"]) {
  test(`a ${role} token is refused: staff have no place in the shop's chat`, async () => {
    const { port } = await startServer();
    assert.deepEqual(await outcome(connect(port, sign({ userId: "u1", role }))), { ok: false, message: "unauthorized" });
  });
}

test("a missing token connects as a guest with no user room", async () => {
  const { io, port } = await startServer();
  assert.deepEqual(await outcome(connect(port, undefined)), { ok: true });
  assert.equal([...io.sockets.sockets.values()][0].data.userId, undefined);
});

test("a malformed (non-string) token is still refused", async () => {
  const { port } = await startServer();
  assert.deepEqual(await outcome(connect(port, 123)), { ok: false, message: "unauthorized" });
});

test("an expired token is refused with 'unauthorized'", async () => {
  const { port } = await startServer();
  const token = sign({ userId: "u1" }, { expiresIn: -10 });
  assert.deepEqual(await outcome(connect(port, token)), { ok: false, message: "unauthorized" });
});

test("a token signed with another secret is refused", async () => {
  const { port } = await startServer();
  const token = sign({ userId: "u1" }, {}, "other-secret");
  assert.deepEqual(await outcome(connect(port, token)), { ok: false, message: "unauthorized" });
});

test("an origin not in ALLOWED_ORIGINS is refused", async () => {
  const { io, port } = await startServer();
  const res = await outcome(connect(port, sign({ userId: "u1" }), "http://evil.test"));
  assert.equal(res.ok, false);
  assert.equal((await io.in("user:u1").fetchSockets()).length, 0);
});

test("a client cannot join another user's room by sending events", async () => {
  const { io, port } = await startServer();
  const client = connect(port, sign({ userId: "u1" }));
  assert.deepEqual(await outcome(client), { ok: true });
  client.emit("join", "user:u2");
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await io.in("user:u2").fetchSockets()).length, 0);
  assert.equal((await io.in("user:u1").fetchSockets()).length, 1);
});
