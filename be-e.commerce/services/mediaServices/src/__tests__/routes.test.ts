import "./helpers/db";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { MemoryCallKeys, setCallKeys } from "../calls/store";
import { setConversationLookup } from "../calls/chat";
import { setMediaEventPublisher } from "../calls/publisher";
import { resetIceCache } from "../ice/servers";
import mediaRoutes from "../routes/media.routes";

const app = new Hono().route("/api/media", mediaRoutes);
const conv = { buyerId: "b", shopId: "s", buyerName: "Buyer", shopName: "Shop" };

const call = (user: string | null, method: string, path: string, body?: unknown) =>
  app.request(`/api/media${path}`, {
    method,
    headers: {
      ...(user ? { "x-user-id": user } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

before(setupTestDb);
after(async () => {
  setConversationLookup(null);
  setMediaEventPublisher(null);
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTables("calls");
  setCallKeys(new MemoryCallKeys());
  resetIceCache();
  setConversationLookup(async (id) => (id === "c1" ? conv : null));
  setMediaEventPublisher(async () => {});
});

describe("media routes", () => {
  it("401 without x-user-id", async () => {
    for (const [m, p] of [
      ["POST", "/calls"],
      ["GET", "/calls/active"],
      ["GET", "/ice-servers"],
      ["POST", "/calls/x/heartbeat"],
    ]) {
      const res = await call(null, m, p, m === "POST" ? {} : undefined);
      assert.equal(res.status, 401, `${m} ${p}`);
      assert.deepEqual(await res.json(), { success: false, message: "Bạn cần đăng nhập" });
    }
  });

  it("POST /calls returns 201 and CallView", async () => {
    const res = await call("b", "POST", "/calls", { conversationId: "c1", socketId: "sock-b" });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.data.status, "ringing");
    assert.equal(body.data.calleeId, "s");
  });

  it("POST /calls with missing socketId -> 400", async () => {
    const res = await call("b", "POST", "/calls", { conversationId: "c1" });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).success, false);
    assert.equal((await call("b", "POST", "/calls", { socketId: "x" })).status, 400);
  });

  it("unknown conversation -> 404 with the error shape", async () => {
    const res = await call("b", "POST", "/calls", { conversationId: "nope", socketId: "s1" });
    assert.equal(res.status, 404);
    assert.equal((await res.json()).success, false);
  });

  it("accept/end roundtrip, heartbeat 204", async () => {
    const started = (await (await call("b", "POST", "/calls", { conversationId: "c1", socketId: "sock-b" })).json()).data;
    const acc = await call("s", "POST", `/calls/${started.id}/accept`, { socketId: "sock-s" });
    assert.equal(acc.status, 200);
    assert.equal((await acc.json()).data.status, "accepted");
    assert.equal((await call("b", "POST", `/calls/${started.id}/heartbeat`)).status, 204);
    const end = await call("b", "POST", `/calls/${started.id}/end`, { reason: "evil" });
    assert.equal(end.status, 200);
    const data = (await end.json()).data;
    assert.equal(data.status, "ended");
  });

  it("reject and cancel", async () => {
    const a = (await (await call("b", "POST", "/calls", { conversationId: "c1", socketId: "x" })).json()).data;
    const rej = await call("s", "POST", `/calls/${a.id}/reject`);
    assert.equal(rej.status, 200);
    assert.equal((await rej.json()).data.status, "rejected");
    const b = (await (await call("b", "POST", "/calls", { conversationId: "c1", socketId: "x" })).json()).data;
    const can = await call("b", "POST", `/calls/${b.id}/cancel`);
    assert.equal(can.status, 200);
    assert.equal((await can.json()).data.status, "cancelled");
  });

  it("GET /calls/active", async () => {
    assert.deepEqual(await (await call("b", "GET", "/calls/active")).json(), { success: true, data: null });
    await call("b", "POST", "/calls", { conversationId: "c1", socketId: "x" });
    const body = await (await call("s", "GET", "/calls/active")).json();
    assert.equal(body.data.status, "ringing");
  });

  it("non-uuid call id -> 404 not a 500", async () => {
    assert.equal((await call("b", "POST", "/calls/not-a-uuid/accept", { socketId: "x" })).status, 404);
  });

  it("an id outside the safe charset -> 404", async () => {
    assert.equal((await call("b", "POST", "/calls/a%20b/end")).status, 404);
  });

  it("GET /ice-servers returns stun", async () => {
    const res = await call("b", "GET", "/ice-servers");
    assert.equal(res.status, 200);
    const urls = (await res.json()).data.iceServers.flatMap((s: { urls: string | string[] }) => s.urls);
    assert.ok(urls.includes("stun:stun.l.google.com:19302"));
  });
});
