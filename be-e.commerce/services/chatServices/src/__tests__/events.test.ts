import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import chatRoutes from "../routes/chat.routes";
import { ChatEvent, publishChatEvent, setChatEventPublisher } from "../events/publisher";

const app = new Hono().route("/api/chat", chatRoutes);
const as = (id: string) => ({ "content-type": "application/json", "x-user-id": id });
const post = (user: string, body: object) =>
  app.request("/api/chat/messages", { method: "POST", headers: as(user), body: JSON.stringify(body) });
// The controller publishes without awaiting; let that promise settle.
const settle = () => new Promise((r) => setImmediate(r));

let captured: ChatEvent[] = [];

before(setupTestDb);
beforeEach(async () => {
  await resetTables("messages", "conversations");
  captured = [];
  setChatEventPublisher(async (e) => {
    captured.push(e);
  });
});
afterEach(() => setChatEventPublisher(null));
after(teardownTestDb);

test("a buyer's first message publishes message.created to the shop", async () => {
  const res = await post("b1", { shopId: "s1", text: "hi" });
  assert.equal(res.status, 200);
  const body = await res.json();
  await settle();
  assert.equal(captured.length, 1);
  const e = captured[0];
  assert.equal(e.type, "message.created");
  assert.equal(e.senderId, "b1");
  assert.equal(e.recipientId, "s1");
  assert.equal(e.conversationId, body.data.conversationId);
  assert.equal(e.message.id, body.data.message.id);
  assert.equal(e.message.createdAt, body.data.message.createdAt);
  assert.ok(e.eventId);
});

test("a shop's reply publishes to the buyer", async () => {
  const first = await (await post("b1", { shopId: "s1", text: "hi" })).json();
  const res = await post("s1", { conversationId: first.data.conversationId, text: "yo" });
  assert.equal(res.status, 200);
  await settle();
  assert.equal(captured.length, 2);
  assert.equal(captured[1].senderId, "s1");
  assert.equal(captured[1].recipientId, "b1");
  assert.equal(captured[1].message.senderRole, "shop");
});

test("a failing publisher does not fail the send", async () => {
  setChatEventPublisher(async () => {
    throw new Error("kafka down");
  });
  const res = await post("b1", { shopId: "s1", text: "hi" });
  assert.equal(res.status, 200);
  const body = await res.json();
  await settle();
  const list = await app.request(`/api/chat/conversations/${body.data.conversationId}/messages`, {
    headers: as("b1"),
  });
  assert.equal(list.status, 200);
  const ids = (await list.json()).data.map((m: { id: string }) => m.id);
  assert.ok(ids.includes(body.data.message.id));
});

test("a rejected send publishes nothing", async () => {
  const res = await post("b1", { shopId: "s1", text: "" });
  assert.equal(res.status, 400);
  await settle();
  assert.equal(captured.length, 0);
});

test("with KAFKA_BROKER unset the default publisher resolves without connecting", async () => {
  setChatEventPublisher(null);
  const saved = process.env.KAFKA_BROKER;
  delete process.env.KAFKA_BROKER;
  try {
    const e: ChatEvent = {
      eventId: "e1",
      type: "message.created",
      conversationId: "c1",
      senderId: "b1",
      recipientId: "s1",
      message: { id: "m1", senderRole: "buyer", text: "hi", createdAt: new Date().toISOString() },
    };
    const timeout = new Promise((_, j) => setTimeout(() => j(new Error("timed out")), 100));
    await Promise.race([publishChatEvent(e), timeout]);
  } finally {
    if (saved !== undefined) process.env.KAFKA_BROKER = saved;
  }
});
