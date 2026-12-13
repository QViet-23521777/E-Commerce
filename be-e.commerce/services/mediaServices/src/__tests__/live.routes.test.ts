import "./helpers/db";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { setRawEventPublisher } from "../events/producer";
import { setMediaEventPublisher } from "../calls/publisher";
import { MemoryCallKeys, setCallKeys } from "../calls/store";
import { app } from "../app";

const events: any[] = [];

const call = (user: string | null, role: string | null, method: string, path: string, body?: unknown) =>
  app.request(`/api/media${path}`, {
    method,
    headers: {
      ...(user ? { "x-user-id": user } : {}),
      ...(role ? { "x-user-role": role } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

const seller = (id: string, method: string, path: string, body?: unknown) => call(id, "seller", method, path, body);

before(async () => {
  process.env.LIVEKIT_URL = "ws://localhost:7880";
  process.env.LIVEKIT_API_KEY = "devkey";
  process.env.LIVEKIT_API_SECRET = "secret-secret-secret-secret-secret";
  await setupTestDb();
});
after(async () => {
  setRawEventPublisher(null);
  setMediaEventPublisher(null);
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTables("live_sessions", "calls");
  events.length = 0;
  setRawEventPublisher(async (_k, e) => {
    events.push(e);
  });
  setMediaEventPublisher(async () => {});
  setCallKeys(new MemoryCallKeys());
});

const create = async (id = "s1", body: unknown = { title: "Live" }) => {
  const res = await seller(id, "POST", "/live", body);
  return res;
};

describe("live routes (whole app)", () => {
  it("calls and ice-servers still require a user", async () => {
    for (const [m, p] of [
      ["POST", "/calls"],
      ["GET", "/calls/active"],
      ["GET", "/ice-servers"],
      ["POST", "/calls/x/heartbeat"],
    ]) {
      const res = await call(null, null, m, p, m === "POST" ? {} : undefined);
      assert.equal(res.status, 401, `${m} ${p}`);
    }
  });

  it("public routes work without x-user-id", async () => {
    const res = await call(null, null, "GET", "/live");
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).data, []);
    assert.equal((await call(null, null, "GET", "/live/00000000-0000-4000-8000-000000000000")).status, 404);
    assert.equal((await call(null, null, "GET", "/live/not-a-uuid")).status, 404);
  });

  it("seller routes: 401 without user, 403 for a buyer", async () => {
    assert.equal((await call(null, null, "POST", "/live", { title: "x" })).status, 401);
    assert.equal((await call("b1", "buyer", "POST", "/live", { title: "x" })).status, 403);
    assert.equal((await call("b1", null, "GET", "/live/mine")).status, 403);
    assert.equal((await call("b1", "buyer", "POST", "/live/x/start")).status, 403);
  });

  it("create validates the title and stores sellerName capped", async () => {
    assert.equal((await create("s1", { title: "" })).status, 400);
    assert.equal((await create("s1", { title: "x".repeat(121) })).status, 400);
    const res = await create("s1", { title: "Hi", sellerName: "n".repeat(90) });
    assert.equal(res.status, 201);
    const d = (await res.json()).data;
    assert.equal(d.sellerName.length, 80);
    assert.equal(d.status, "scheduled");
    assert.equal(d.viewers, 0);
  });

  it("another seller cannot start or end", async () => {
    const id = (await (await create()).json()).data.id;
    assert.equal((await seller("s2", "POST", `/live/${id}/start`)).status, 403);
    assert.equal((await seller("s2", "POST", `/live/${id}/end`)).status, 403);
    assert.equal(events.length, 0);
  });

  it("full lifecycle: start twice, list, viewer token, end once, start after end", async () => {
    const id = (await (await create()).json()).data.id;
    assert.equal((await call(null, null, "POST", `/live/${id}/viewer-token`)).status, 409);

    const a = await seller("s1", "POST", `/live/${id}/start`);
    assert.equal(a.status, 200);
    const ad = (await a.json()).data;
    assert.equal(ad.session.status, "live");
    assert.ok(ad.token);
    const b = await seller("s1", "POST", `/live/${id}/start`);
    assert.ok((await b.json()).data.token);
    assert.equal(events.filter((e) => e.type === "live.started").length, 1);

    assert.deepEqual(((await (await call(null, null, "GET", "/live")).json()).data as any[]).map((s) => s.id), [id]);
    const vt = await call(null, null, "POST", `/live/${id}/viewer-token`);
    assert.equal(vt.status, 200);
    assert.ok((await vt.json()).data.token);

    const e1 = await seller("s1", "POST", `/live/${id}/end`);
    assert.equal(e1.status, 200);
    assert.equal((await e1.json()).data.status, "ended");
    await seller("s1", "POST", `/live/${id}/end`);
    assert.equal(events.filter((e) => e.type === "live.ended").length, 1);

    const late = await seller("s1", "POST", `/live/${id}/start`);
    assert.equal(late.status, 409);
    assert.equal((await late.json()).message, "Buổi live đã kết thúc");
    assert.equal((await call(null, null, "POST", `/live/${id}/viewer-token`)).status, 409);
    assert.deepEqual((await (await call(null, null, "GET", "/live")).json()).data, []);
  });

  it("GET /live/mine lists only the seller's sessions", async () => {
    await create("s1");
    await create("s2");
    const d = (await (await seller("s1", "GET", "/live/mine")).json()).data;
    assert.equal(d.length, 1);
    assert.equal(d[0].sellerId, "s1");
  });

  it("start and viewer-token return 503 when LiveKit is unconfigured", async () => {
    const id = (await (await create()).json()).data.id;
    const saved = process.env.LIVEKIT_API_SECRET;
    delete process.env.LIVEKIT_API_SECRET;
    try {
      const a = await seller("s1", "POST", `/live/${id}/start`);
      assert.equal(a.status, 503);
      assert.equal((await a.json()).message, "Livestream chưa được cấu hình");
      assert.equal((await call(null, null, "POST", `/live/${id}/viewer-token`)).status, 503);
    } finally {
      process.env.LIVEKIT_API_SECRET = saved;
    }
  });
});
