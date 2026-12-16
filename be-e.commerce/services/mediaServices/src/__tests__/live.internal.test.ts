import "./helpers/db";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { liveMessages, liveSessions } from "../db/schema";
import { app } from "../app";

const SECRET = "internal-test-secret";
const json = async (r: Response) => (await r.json()) as any;

const internal = (method: string, path: string, body?: unknown, secret: string | null = SECRET) =>
  app.request(`/internal/live${path}`, {
    method,
    headers: {
      ...(secret ? { "x-internal-secret": secret } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
const pub = (path: string) => app.request(`/api/media/live${path}`);

const mk = async (status = "live", seller = "s1") => {
  const [r] = await getDb().insert(liveSessions).values({ sellerId: seller, title: "T", status }).returning();
  return r.id;
};
const msg = (sessionId: string, i: number, over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  sessionId,
  userId: "user-1234",
  userName: "Khách hàng 1234",
  text: `hello ${i}`,
  at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
  ...over,
});
const peakOf = async (id: string) => (await getDb().select().from(liveSessions).where(eq(liveSessions.id, id)))[0].peakViewers;

before(async () => {
  process.env.INTERNAL_SECRET = SECRET;
  await setupTestDb();
});
after(teardownTestDb);
beforeEach(() => resetTables("live_sessions", "live_messages"));

describe("live internal endpoints", () => {
  it("every internal endpoint is 401 without or with a wrong secret", async () => {
    const id = await mk();
    for (const secret of [null, "nope"]) {
      assert.equal((await internal("POST", `/${id}/messages`, { messages: [msg(id, 1)] }, secret)).status, 401);
      assert.equal((await internal("POST", `/${id}/viewers`, { count: 5 }, secret)).status, 401);
      assert.equal((await internal("GET", `/${id}/status`, undefined, secret)).status, 401);
    }
    assert.equal((await getDb().select().from(liveMessages)).length, 0);
    assert.equal(await peakOf(id), 0);
  });

  it("status returns {status, sellerId}; unknown or malformed id is 404", async () => {
    const id = await mk("live", "shop-7");
    const res = await internal("GET", `/${id}/status`);
    assert.equal(res.status, 200);
    assert.deepEqual((await json(res)).data, { status: "live", sellerId: "shop-7" });
    assert.equal((await internal("GET", `/00000000-0000-4000-8000-000000000000/status`)).status, 404);
    assert.equal((await internal("GET", `/xyz/status`)).status, 404);
  });

  it("stores messages; the same ids twice insert once", async () => {
    const id = await mk();
    const batch = [msg(id, 1), msg(id, 2)];
    assert.equal((await internal("POST", `/${id}/messages`, { messages: batch })).status, 200);
    assert.equal((await internal("POST", `/${id}/messages`, { messages: [...batch, msg(id, 3)] })).status, 200);
    assert.equal((await getDb().select().from(liveMessages)).length, 3);
  });

  it("messages for an unknown session is 404; a bad body is 400; an invalid message is skipped", async () => {
    const id = await mk();
    assert.equal((await internal("POST", `/00000000-0000-4000-8000-000000000000/messages`, { messages: [msg(id, 1)] })).status, 404);
    assert.equal((await internal("POST", `/${id}/messages`, {})).status, 400);
    const good = msg(id, 1);
    const res = await internal("POST", `/${id}/messages`, {
      messages: [good, { ...msg(id, 2), id: "not-a-uuid" }, { ...msg(id, 3), text: "" }, { ...msg(id, 4), userId: 5 }],
    });
    assert.equal(res.status, 200);
    const rows = await getDb().select().from(liveMessages);
    assert.deepEqual(rows.map((r) => r.id), [good.id]);
  });

  it("stores under the path session id, never one the body claims", async () => {
    const id = await mk();
    const other = await mk();
    await internal("POST", `/${id}/messages`, { messages: [msg(other, 1)] });
    const rows = await getDb().select().from(liveMessages);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].sessionId, id);
  });

  it("peak viewers only increases", async () => {
    const id = await mk();
    for (const [count, expected] of [[5, 5], [3, 5], [9, 9], [0, 9]] as const) {
      assert.equal((await internal("POST", `/${id}/viewers`, { count })).status, 200);
      assert.equal(await peakOf(id), expected);
    }
    for (const count of [-1, 1.5, "7", null]) {
      assert.equal((await internal("POST", `/${id}/viewers`, { count })).status, 400);
    }
    assert.equal(await peakOf(id), 9);
    assert.equal((await internal("POST", `/00000000-0000-4000-8000-000000000000/viewers`, { count: 1 })).status, 404);
  });
});

describe("GET /live/:id/messages", () => {
  it("returns the last 50 in the chat shape, oldest first", async () => {
    const id = await mk();
    const all = Array.from({ length: 60 }, (_, i) => msg(id, i));
    await internal("POST", `/${id}/messages`, { messages: all });
    const res = await pub(`/${id}/messages`);
    assert.equal(res.status, 200);
    const data = (await json(res)).data;
    assert.equal(data.length, 50);
    assert.deepEqual(data.map((m: any) => m.id), all.slice(10).map((m) => m.id));
    assert.deepEqual(data[0], all[10]);
    assert.deepEqual(Object.keys(data[0]).sort(), ["at", "id", "sessionId", "text", "userId", "userName"]);
  });

  it("is public, empty for a session without chat, and 404 for an unknown session", async () => {
    const id = await mk();
    assert.deepEqual((await json(await pub(`/${id}/messages`))).data, []);
    assert.equal((await pub(`/00000000-0000-4000-8000-000000000000/messages`)).status, 404);
  });

  it("only returns that session's messages", async () => {
    const a = await mk();
    const b = await mk();
    await internal("POST", `/${a}/messages`, { messages: [msg(a, 1)] });
    await internal("POST", `/${b}/messages`, { messages: [msg(b, 2)] });
    const data = (await json(await pub(`/${a}/messages`))).data;
    assert.equal(data.length, 1);
    assert.equal(data[0].sessionId, a);
  });
});
