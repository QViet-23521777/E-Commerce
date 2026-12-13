import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { createSocketServer } from "../socket/server";
import { liveRoomsOf } from "../socket/live";
import { deliverLiveEvent, parseLiveEvent } from "../events/media";
import { memoryLiveDeps } from "../live/deps";
import { memoryChatRateLimiter } from "../live/rateLimit";

const SECRET = "test-secret";
const ORIGIN = "http://allowed.test";
const THROTTLE = 150;

let cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.reverse()) await fn();
  cleanups = [];
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function setup() {
  const deps = memoryLiveDeps(
    { s1: { status: "live", sellerId: "seller1" }, old: { status: "ended", sellerId: "seller1" } },
    { s1: [{ id: "m1", sessionId: "s1", userId: "u9", userName: "Khách hàng u9", text: "hi", at: "2026-12-13T00:00:00.000Z" }] },
  );
  const server = http.createServer();
  const io = createSocketServer(server, { jwtSecret: SECRET, allowedOrigins: [ORIGIN] }, undefined, {
    deps,
    viewerThrottleMs: THROTTLE,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise<void>((r) => io.close(() => r())));
  const port = (server.address() as AddressInfo).port;
  const connect = (token?: string): Promise<ClientSocket> =>
    new Promise((resolve, reject) => {
      const c = ioClient(`http://127.0.0.1:${port}`, {
        transports: ["websocket"],
        extraHeaders: { origin: ORIGIN },
        auth: token === undefined ? {} : { token },
        reconnection: false,
        forceNew: true,
      });
      cleanups.push(() => void c.disconnect());
      c.once("connect", () => resolve(c));
      c.once("connect_error", (e) => reject(e));
    });
  return { io, deps, connect };
}

const once = <T = any>(c: ClientSocket, ev: string) => new Promise<T>((r) => c.once(ev, r));
const collect = (c: ClientSocket, ev: string) => {
  const got: any[] = [];
  c.on(ev, (p) => got.push(p));
  return got;
};

test("a tokenless guest connects and joins a live session, getting history", async () => {
  const { io, connect } = await setup();
  const g = await connect();
  const hist = once(g, "live:history");
  g.emit("live:join", { sessionId: "s1" });
  const h = await hist;
  assert.equal(h.sessionId, "s1");
  assert.equal(h.messages.length, 1);
  assert.equal((await io.in("live:s1").fetchSockets()).length, 1);
});

test("an expired token is still rejected, not downgraded to a guest", async () => {
  const { connect } = await setup();
  const token = jwt.sign({ userId: "u1" }, SECRET, { expiresIn: -10 });
  await assert.rejects(connect(token), /unauthorized/);
});

test("a guest has no user room: chat messages to a user do not reach it", async () => {
  const { io, connect } = await setup();
  const g = await connect();
  const got = collect(g, "chat:message");
  await sleep(50);
  io.to("user:u1").emit("chat:message", { x: 1 });
  await sleep(100);
  assert.equal(got.length, 0);
  assert.equal((await io.in("user:u1").fetchSockets()).length, 0);
});

test("a join on an ended or unknown session errors and does not join", async () => {
  const { io, connect } = await setup();
  const g = await connect();
  const hist = collect(g, "live:history");
  for (const id of ["old", "nope", "bad id!"]) {
    const err = id === "bad id!" ? null : once(g, "live:error");
    g.emit("live:join", { sessionId: id });
    if (err) assert.deepEqual(await err, { message: "Buổi live đã kết thúc" });
  }
  await sleep(50);
  assert.equal(hist.length, 0);
  assert.equal((await io.in("live:old").fetchSockets()).length, 0);
});

test("viewer count goes 1 -> 2 -> 1, throttled and only on change", async () => {
  const { deps, connect } = await setup();
  const a = await connect();
  const counts: number[] = [];
  const times: number[] = [];
  a.on("live:viewers", (p) => {
    counts.push(p.count);
    times.push(Date.now());
  });
  a.emit("live:join", { sessionId: "s1" });
  await once(a, "live:history");
  await sleep(40);
  assert.deepEqual(counts, [1]);

  const b = await connect();
  b.emit("live:join", { sessionId: "s1" });
  await once(b, "live:history");
  b.emit("live:leave", { sessionId: "s1" });
  await sleep(THROTTLE * 2 + 50);
  // the join and leave within one window collapse into one recount: count is back to 1, no emit
  assert.deepEqual(counts, [1]);

  const c = await connect();
  c.emit("live:join", { sessionId: "s1" });
  await once(c, "live:history");
  await sleep(THROTTLE + 80);
  assert.deepEqual(counts, [1, 2]);
  c.disconnect();
  await sleep(THROTTLE + 80);
  assert.deepEqual(counts, [1, 2, 1]);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= THROTTLE - 20);
  assert.equal(deps.cache.values.get("s1"), 1);
  assert.ok(deps.reports.some(([, n]) => n === 2));
});

test("live.pinned, live.voucher and live.ended reach the room; ended empties it", async () => {
  const { io, connect, deps } = await setup();
  const g = await connect();
  g.emit("live:join", { sessionId: "s1" });
  await once(g, "live:history");
  const rooms = liveRoomsOf(io)!;
  const product = { productId: "p", inventoryId: "i", sellerId: "seller1", name: "n", price: 1000, image: "x" };

  const pinned = once(g, "live:pinned");
  deliverLiveEvent(rooms, parseLiveEvent(JSON.stringify({ type: "live.pinned", sessionId: "s1", product }))!);
  assert.deepEqual(await pinned, { sessionId: "s1", product });

  const voucher = once(g, "live:voucher");
  deliverLiveEvent(rooms, parseLiveEvent(JSON.stringify({ type: "live.voucher", sessionId: "s1", code: "LIVE1" }))!);
  assert.deepEqual(await voucher, { sessionId: "s1", code: "LIVE1" });

  deps.sessions.s1 = { status: "ended", sellerId: "seller1" };
  const ended = once(g, "live:ended");
  deliverLiveEvent(rooms, parseLiveEvent(JSON.stringify({ type: "live.ended", sessionId: "s1", reason: "host" }))!);
  assert.deepEqual(await ended, { sessionId: "s1", reason: "host" });
  await sleep(50);
  assert.equal((await io.in("live:s1").fetchSockets()).length, 0);
  const err = once(g, "live:error");
  g.emit("live:join", { sessionId: "s1" });
  assert.deepEqual(await err, { message: "Buổi live đã kết thúc" });
});

test("parseLiveEvent rejects other or malformed events", () => {
  assert.equal(parseLiveEvent("nope"), null);
  assert.equal(parseLiveEvent(null), null);
  assert.equal(parseLiveEvent(JSON.stringify({ type: "live.started" })), null);
  assert.equal(parseLiveEvent(JSON.stringify({ type: "live.voucher", sessionId: "s1" })), null);
  assert.equal(parseLiveEvent(JSON.stringify({ type: "live.ended", reason: "host" })), null);
  assert.deepEqual(parseLiveEvent(JSON.stringify({ type: "live.pinned", sessionId: "s1", product: null })), {
    type: "live.pinned",
    sessionId: "s1",
    product: null,
  });
});

test("a steady room refreshes the viewer cache with no join or leave, and stops when it ends", async () => {
  const deps = memoryLiveDeps({ s1: { status: "live", sellerId: "seller1" } });
  let sets = 0;
  const orig = deps.viewerCache.set;
  deps.viewerCache.set = async (id, n) => {
    sets++;
    return orig(id, n);
  };
  const server = http.createServer();
  const io = createSocketServer(server, { jwtSecret: SECRET, allowedOrigins: [ORIGIN] }, undefined, {
    deps,
    viewerThrottleMs: 20,
    viewerRefreshMs: 60,
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise<void>((r) => io.close(() => r())));
  const c = ioClient(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, {
    transports: ["websocket"],
    extraHeaders: { origin: ORIGIN },
    reconnection: false,
    forceNew: true,
  });
  cleanups.push(() => void c.disconnect());
  c.emit("live:join", { sessionId: "s1" });
  await once(c, "live:history");
  await sleep(300);
  assert.ok(sets >= 3, `expected periodic refresh, got ${sets}`);
  deliverLiveEvent(liveRoomsOf(io)!, { type: "live.ended", sessionId: "s1", reason: "host" });
  await sleep(50);
  const after = sets;
  await sleep(200);
  assert.equal(sets, after);
});

test("live:join is rate limited per socket", async () => {
  const { connect } = await setup();
  const g = await connect();
  const errs = collect(g, "live:error");
  for (let i = 0; i < 7; i++) g.emit("live:join", { sessionId: "s1" });
  await sleep(200);
  assert.equal(errs.length, 2);
  assert.deepEqual(errs[0], { message: "Bạn gửi quá nhanh, chờ chút nhé" });
});

test("the status cache is bounded and evicts the oldest entries", async () => {
  const { httpLiveDeps, memoryViewerCache } = await import("../live/deps");
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response(JSON.stringify({ data: { status: "live", sellerId: "x" } }), { status: 200 });
  }) as typeof fetch;
  try {
    const deps = httpLiveDeps({ mediaServiceUrl: "http://m", internalSecret: "x", statusCacheMax: 3 }, memoryViewerCache(), memoryChatRateLimiter());
    for (let i = 0; i < 10; i++) await deps.status(`id${i}`);
    assert.equal(deps.cacheSize(), 3);
    await deps.status("id9");
    assert.equal(calls, 10); // newest still cached
    await deps.status("id0");
    assert.equal(calls, 11); // oldest was evicted
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("join refused while scheduled; after live.started a new join succeeds", async () => {
  const { io, deps, connect } = await setup();
  deps.sessions.sch = { status: "scheduled", sellerId: "seller1" };
  const g = await connect();
  const err = once(g, "live:error");
  g.emit("live:join", { sessionId: "sch" });
  assert.deepEqual(await err, { message: "Buổi live chưa bắt đầu" });
  deps.sessions.sch.status = "live";
  deliverLiveEvent(liveRoomsOf(io)!, parseLiveEvent(JSON.stringify({ type: "live.started", sessionId: "sch", sellerId: "seller1", title: "t" }))!);
  const hist = once(g, "live:history");
  g.emit("live:join", { sessionId: "sch" });
  assert.equal((await hist).sessionId, "sch");
});

test("a scheduled status is never cached: once media says live, join succeeds without the event", async () => {
  const { httpLiveDeps, memoryViewerCache } = await import("../live/deps");
  const realFetch = globalThis.fetch;
  let status = "scheduled";
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ data: { status, sellerId: "s" } }), { status: 200 })) as typeof fetch;
  try {
    const deps = httpLiveDeps({ mediaServiceUrl: "http://m", internalSecret: "x" }, memoryViewerCache(), memoryChatRateLimiter());
    assert.equal((await deps.status("a"))?.status, "scheduled");
    assert.equal(deps.cacheSize(), 0);
    status = "live";
    assert.equal((await deps.status("a"))?.status, "live");
  } finally {
    globalThis.fetch = realFetch;
  }
});
