import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import chatRoutes from "../routes/chat.routes";

const app = new Hono().route("/api/chat", chatRoutes);
const as = (id: string) => ({ "content-type": "application/json", "x-user-id": id });

before(setupTestDb);
beforeEach(() => resetTables("messages", "conversations"));
after(teardownTestDb);

test("requests without x-user-id answer 401", async () => {
  const res = await app.request("/api/chat/conversations");
  assert.equal(res.status, 401);
});

test("send, list and read keep the response shape", async () => {
  const first = await app.request("/api/chat/messages", {
    method: "POST",
    headers: as("b1"),
    body: JSON.stringify({ shopId: "s1", text: "hi", productRef: { productId: "p1", name: "A" } }),
  });
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.deepEqual(Object.keys(body.data), ["conversationId", "message"]);
  assert.deepEqual(Object.keys(body.data.message), [
    "id",
    "senderRole",
    "text",
    "kind",
    "productRef",
    "createdAt",
  ]);
  assert.match(body.data.message.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  const id = body.data.conversationId;

  const second = await app.request("/api/chat/messages", {
    method: "POST",
    headers: as("b1"),
    body: JSON.stringify({ conversationId: id, text: "again" }),
  });
  assert.deepEqual(Object.keys((await second.json()).data.message), [
    "id",
    "senderRole",
    "text",
    "kind",
    "createdAt",
  ]);

  const list = await app.request(`/api/chat/conversations/${id}/messages`, { headers: as("s1") });
  const { data } = await list.json();
  assert.equal(data.length, 2);
  assert.deepEqual(Object.keys(data[0]), ["id", "senderRole", "text", "kind", "productRef", "createdAt"]);
  assert.deepEqual(Object.keys(data[1]), ["id", "senderRole", "text", "kind", "createdAt"]);

  const read = await app.request(`/api/chat/conversations/${id}/read`, {
    method: "POST",
    headers: as("s1"),
  });
  assert.deepEqual(await read.json(), { success: true });
});

test("bad ids answer 400 and unknown ids 404, never 500", async () => {
  const bad = await app.request("/api/chat/conversations/not-an-id/messages", {
    headers: as("b1"),
  });
  assert.equal(bad.status, 400);
  const unknown = await app.request(`/api/chat/conversations/${randomUUID()}/messages`, {
    headers: as("b1"),
  });
  assert.equal(unknown.status, 404);
  const notJson = await app.request("/api/chat/messages", {
    method: "POST",
    headers: as("b1"),
    body: "not json",
  });
  assert.equal(notJson.status, 400);
  assert.equal((await notJson.json()).message, "text là bắt buộc");
});
