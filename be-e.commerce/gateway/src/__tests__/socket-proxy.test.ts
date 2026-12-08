import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import { Server } from "socket.io";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { attachSocketProxy } from "../socketProxy";

let cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.reverse()) await fn();
  cleanups = [];
});

const portOf = (s: http.Server) => (s.address() as AddressInfo).port;
const listen = (s: http.Server) => new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));

async function startTarget(): Promise<number> {
  const server = http.createServer();
  const io = new Server(server, { transports: ["websocket"] });
  io.on("connection", (s) => s.emit("hello", "world"));
  await listen(server);
  cleanups.push(() => new Promise<void>((r) => io.close(() => r())));
  return portOf(server);
}

async function startFront(target: string, maxPerIp?: number): Promise<number> {
  const server = http.createServer((_req, res) => {
    res.end("plain");
  });
  attachSocketProxy(server, target, maxPerIp);
  await listen(server);
  cleanups.push(
    () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  );
  return portOf(server);
}

function client(port: number): ClientSocket {
  const c = ioClient(`http://127.0.0.1:${port}`, {
    transports: ["websocket"],
    reconnection: false,
    forceNew: true,
  });
  cleanups.push(() => {
    c.disconnect();
  });
  return c;
}

const outcome = (c: ClientSocket) =>
  new Promise<"connect" | "error">((r) => {
    c.once("connect", () => r("connect"));
    c.once("connect_error", () => r("error"));
  });

test("a socket.io client connects through the proxy and receives an event", async () => {
  const target = await startTarget();
  const front = await startFront(`http://127.0.0.1:${target}`);
  const c = client(front);
  const got = await new Promise<string>((r, j) => {
    c.once("hello", r);
    c.once("connect_error", j);
  });
  assert.equal(got, "world");
});

test("an upgrade on another path is answered 404 and closed", async () => {
  const front = await startFront("http://127.0.0.1:1");
  const result = await new Promise<string>((resolve) => {
    const req = http.request({
      host: "127.0.0.1",
      port: front,
      path: "/other",
      headers: { Connection: "Upgrade", Upgrade: "websocket" },
    });
    req.on("upgrade", () => resolve("upgraded"));
    req.on("response", (res) => resolve(`response ${res.statusCode}`));
    req.on("error", () => resolve("closed"));
    req.on("close", () => resolve("closed"));
    req.end();
  });
  assert.equal(result, "response 404");
});

test("a down target does not crash the proxy", async () => {
  // A port that was open and is now closed.
  const tmp = http.createServer();
  await listen(tmp);
  const deadPort = portOf(tmp);
  await new Promise<void>((r) => tmp.close(() => r()));

  const front = await startFront(`http://127.0.0.1:${deadPort}`);
  assert.equal(await outcome(client(front)), "error");
  const res = await fetch(`http://127.0.0.1:${front}/`);
  assert.equal(await res.text(), "plain");
});

test("a visitor IP past the cap is refused", async () => {
  const target = await startTarget();
  const front = await startFront(`http://127.0.0.1:${target}`, 2);
  const a = client(front);
  const b = client(front);
  assert.equal(await outcome(a), "connect");
  assert.equal(await outcome(b), "connect");
  assert.equal(await outcome(client(front)), "error");

  a.disconnect();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await outcome(client(front)), "connect");
});
