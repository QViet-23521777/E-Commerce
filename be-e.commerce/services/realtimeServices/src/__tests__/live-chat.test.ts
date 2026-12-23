import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { createSocketServer } from "../socket/server";
import { memoryLiveDeps } from "../live/deps";
import { censor } from "../socket/banned";
import { liveRoomsOf } from "../socket/live";

const SECRET = "test-secret";
const ORIGIN = "http://allowed.test";

let cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.reverse()) await fn();
  cleanups = [];
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const once = <T = any>(c: ClientSocket, ev: string) => new Promise<T>((r) => c.once(ev, r));

async function setup(chatFlushMs = 100) {
  const deps = memoryLiveDeps({ s1: { status: "live", sellerId: "seller1" } });
  const server = http.createServer();
  const io = createSocketServer(server, { jwtSecret: SECRET, allowedOrigins: [ORIGIN] }, undefined, {
    deps,
    viewerThrottleMs: 50,
    chatFlushMs,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise<void>((r) => io.close(() => r())));
  const port = (server.address() as AddressInfo).port;
  const connect = (userId?: string): Promise<ClientSocket> =>
    new Promise((resolve, reject) => {
      const c = ioClient(`http://127.0.0.1:${port}`, {
        transports: ["websocket"],
        extraHeaders: { origin: ORIGIN },
        auth: userId ? { token: jwt.sign({ userId }, SECRET) } : {},
        reconnection: false,
        forceNew: true,
      });
      cleanups.push(() => void c.disconnect());
      c.once("connect", () => resolve(c));
      c.once("connect_error", reject);
    });
  const join = async (c: ClientSocket) => {
    const h = once(c, "live:history");
    c.emit("live:join", { sessionId: "s1" });
    await h;
  };
  return { io, deps, connect, join };
}

test("a guest chatting gets a login error", async () => {
  const { connect, join } = await setup();
  const g = await connect();
  await join(g);
  const err = once(g, "live:error");
  g.emit("live:chat", { sessionId: "s1", text: "hi" });
  assert.deepEqual(await err, { message: "Đăng nhập để chat", code: "socket.loginToChat" });
});

test("an authed user's chat reaches another socket in the room, with the pinned shape", async () => {
  const { connect, join } = await setup();
  const a = await connect("user-abcd1234");
  const b = await connect();
  await join(a);
  await join(b);
  const got = once(b, "live:chat");
  a.emit("live:chat", { sessionId: "s1", text: "  xin chào  " });
  const m = await got;
  assert.equal(m.text, "xin chào");
  assert.equal(m.userId, "user-abcd1234");
  assert.equal(m.userName, "Khách hàng 1234");
  assert.equal(m.sessionId, "s1");
  assert.match(m.id, /^[0-9a-f-]{36}$/);
  assert.equal(new Date(m.at).toISOString(), m.at);
});

test("chat from a socket that has not joined the room is ignored", async () => {
  const { connect, join, deps } = await setup(50);
  const a = await connect("u1");
  const b = await connect("u2");
  await join(b);
  const seen: any[] = [];
  b.on("live:chat", (m) => seen.push(m));
  a.emit("live:chat", { sessionId: "s1", text: "hello" });
  await sleep(200);
  assert.equal(seen.length, 0);
  assert.equal(deps.flushed.length, 0);
});

test("a second message within 2 s is rate limited", async () => {
  const { connect, join } = await setup();
  const a = await connect("u1");
  await join(a);
  const first = once(a, "live:chat");
  a.emit("live:chat", { sessionId: "s1", text: "one" });
  await first;
  const err = once(a, "live:error");
  a.emit("live:chat", { sessionId: "s1", text: "two" });
  assert.deepEqual(await err, { message: "Bạn gửi quá nhanh, chờ chút nhé", code: "socket.rateLimited" });
});

test("censor replaces banned words case-insensitively", () => {
  assert.equal(censor("Đụ má VCL fuck"), "*** má *** ***");
  assert.equal(censor("admin dmx"), "admin dmx");
});

test("text over 200 characters is cut; whitespace-only text is ignored", async () => {
  const { connect, join } = await setup();
  const a = await connect("u1");
  await join(a);
  const got: any[] = [];
  a.on("live:chat", (m) => got.push(m));
  a.emit("live:chat", { sessionId: "s1", text: "   \n " });
  await sleep(100);
  assert.equal(got.length, 0);
  a.emit("live:chat", { sessionId: "s1", text: "x".repeat(500) });
  await sleep(150);
  assert.equal(got.length, 1);
  assert.equal(got[0].text.length, 200);
});

test("a banned word typed in decomposed (NFD) form is still censored", async () => {
  const { connect, join } = await setup();
  const a = await connect("u1");
  await join(a);
  const got = once(a, "live:chat");
  const nfd = "địt mẹ".normalize("NFD");
  assert.notEqual(nfd, "địt mẹ");
  a.emit("live:chat", { sessionId: "s1", text: nfd });
  assert.equal((await got).text, "*** mẹ");
});

test("censoring a 2-letter word near the limit cannot push the text over 200", async () => {
  const { connect, join } = await setup();
  const a = await connect("u1");
  await join(a);
  const got = once(a, "live:chat");
  const text = "dm " + "x".repeat(197); // 200 chars; "dm" -> "***" adds one
  assert.equal(text.length, 200);
  a.emit("live:chat", { sessionId: "s1", text });
  const m = await got;
  assert.ok(m.text.length <= 200, `got ${m.text.length}`);
  assert.ok(m.text.startsWith("*** x"));
});

test("the seller's userName is Shop", async () => {
  const { connect, join } = await setup();
  const s = await connect("seller1");
  await join(s);
  const got = once(s, "live:chat");
  s.emit("live:chat", { sessionId: "s1", text: "welcome" });
  assert.equal((await got).userName, "Shop");
});

test("the flush carries the same ids that were broadcast", async () => {
  const { connect, join, deps } = await setup(100);
  const a = await connect("u1");
  await join(a);
  const got = once(a, "live:chat");
  a.emit("live:chat", { sessionId: "s1", text: "persist me" });
  const m = await got;
  await sleep(300);
  assert.equal(deps.flushed.length, 1);
  assert.equal(deps.flushed[0][0], "s1");
  assert.deepEqual(deps.flushed[0][1].map((x) => x.id), [m.id]);
});

test("a failed flush is retried once, then dropped", async () => {
  const { connect, join, deps } = await setup(50);
  let calls = 0;
  deps.flushMessages = async () => {
    calls++;
    throw new Error("down");
  };
  const origError = console.error;
  console.error = () => {};
  cleanups.push(() => void (console.error = origError));
  const a = await connect("u1");
  await join(a);
  const got = once(a, "live:chat");
  a.emit("live:chat", { sessionId: "s1", text: "lost" });
  await got;
  await sleep(300);
  assert.equal(calls, 2);
});

test("chat sent after the session ended is ignored: not broadcast, not flushed", async () => {
  const { io, connect, join, deps } = await setup(50);
  const a = await connect("u1");
  const b = await connect("u2");
  await join(a);
  await join(b);
  const ended = once(a, "live:ended");
  liveRoomsOf(io)!.end("s1", { sessionId: "s1", reason: "host" });
  await ended;
  await sleep(100);
  const seen: any[] = [];
  a.on("live:chat", (m) => seen.push(m));
  b.on("live:chat", (m) => seen.push(m));
  a.emit("live:chat", { sessionId: "s1", text: "too late" });
  await sleep(300);
  assert.equal(seen.length, 0);
  assert.equal(deps.flushed.length, 0);
});
