import { after, afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { conversations } from "../db/schema";
import internalRoutes from "../routes/internal.routes";
import chatRoutes from "../routes/chat.routes";
import { handleMediaEvent, MediaEvent } from "../events/consumer";
import { ChatEvent, setChatEventPublisher } from "../events/publisher";
import { callSummary, listMessages, recordCall, sendMessage } from "../services/chat.services";

process.env.INTERNAL_SECRET = "test-secret";
const app = new Hono().route("/internal", internalRoutes).route("/api/chat", chatRoutes);

let captured: ChatEvent[] = [];
let convId = "";

const conv = async () => {
  const [row] = await getDb().select().from(conversations).where(eq(conversations.id, convId));
  return row;
};

const evt = (over: Partial<MediaEvent> = {}): MediaEvent => ({
  eventId: randomUUID(),
  type: "call.missed",
  callId: randomUUID(),
  conversationId: convId,
  callerId: "b1",
  calleeId: "s1",
  callerName: "Bob",
  calleeName: "Shop A",
  status: "missed",
  durationSec: null,
  at: new Date().toISOString(),
  ...over,
});

before(setupTestDb);
beforeEach(async () => {
  await resetTables("messages", "conversations");
  captured = [];
  setChatEventPublisher(async (e) => {
    captured.push(e);
  });
  const r = await sendMessage({ userId: "b1", shopId: "s1", shopName: "Shop A", buyerName: "Bob", text: "hi" });
  assert.equal(r.ok, true);
  convId = (r as { conversationId: string }).conversationId;
});
afterEach(() => setChatEventPublisher(null));
after(teardownTestDb);

test("internal lookup 401 without secret, 404 unknown, 200 with ids", async () => {
  assert.equal((await app.request(`/internal/conversations/${convId}`)).status, 401);
  const h = { "x-internal-secret": "test-secret" };
  assert.equal((await app.request(`/internal/conversations/${randomUUID()}`, { headers: h })).status, 404);
  assert.equal((await app.request("/internal/conversations/not-a-uuid", { headers: h })).status, 404);
  const res = await app.request(`/internal/conversations/${convId}`, { headers: h });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    success: true,
    data: { buyerId: "b1", shopId: "s1", buyerName: "Bob", shopName: "Shop A" },
  });
});

test("recordCall missed inserts one call message, bumps unread for callee, sets last_message", async () => {
  const before = await conv();
  const r = await recordCall(evt());
  assert.ok(r);
  assert.equal(r.inserted, true);
  assert.equal(r.recipientId, "s1");
  assert.equal(r.message.kind, "call");
  assert.deepEqual(r.message.call, { status: "missed", durationSec: null });
  const after = await conv();
  assert.equal(after.lastMessage, "Cuộc gọi nhỡ");
  assert.equal(after.lastSenderRole, "buyer");
  assert.equal(after.unreadShop, before.unreadShop + 1);
  assert.equal(after.unreadBuyer, before.unreadBuyer);
});

test("recordCall twice with same callId inserts once and unread bumped once", async () => {
  const e = evt();
  const base = (await conv()).unreadShop;
  assert.equal((await recordCall(e))?.inserted, true);
  assert.equal((await recordCall(e))?.inserted, false);
  assert.equal((await conv()).unreadShop, base + 1);
  const list = await listMessages("b1", convId);
  assert.equal(list.ok && list.messages.filter((m) => m.kind === "call").length, 1);
});

test("ended 125 s -> 2 phút; short and other summaries", async () => {
  const r = await recordCall(evt({ type: "call.ended", status: "ended", durationSec: 125 }));
  assert.equal(r?.message.text, "Cuộc gọi video · 2 phút");
  assert.equal((await conv()).lastMessage, "Cuộc gọi video · 2 phút");
  assert.equal(callSummary("ended", 42), "Cuộc gọi video · 42 giây");
  assert.equal(callSummary("rejected", null), "Cuộc gọi bị từ chối");
  assert.equal(callSummary("cancelled", null), "Cuộc gọi đã huỷ");
});

test("call.ringing is ignored; unknown or non-UUID conversation gives null", async () => {
  assert.equal(await recordCall(evt({ type: "call.ringing", status: "ringing" as never })), null);
  await handleMediaEvent(Buffer.from(JSON.stringify(evt({ type: "call.ringing" }))));
  assert.equal(captured.length, 0);
  assert.equal(await recordCall(evt({ conversationId: randomUUID() })), null);
  assert.equal(await recordCall(evt({ conversationId: "nope" })), null);
  await handleMediaEvent(Buffer.from("{not json"));
  await handleMediaEvent(null);
  assert.equal(captured.length, 0);
});

test("a caller outside the conversation records nothing", async () => {
  assert.equal(await recordCall(evt({ callerId: "intruder" })), null);
  await handleMediaEvent(Buffer.from(JSON.stringify(evt({ callerId: "intruder" }))));
  assert.equal(captured.length, 0);
  const list = await listMessages("b1", convId);
  assert.equal(list.ok && list.messages.length, 1);
});

test("a malformed durationSec on call.ended is stored as null without throwing", async () => {
  const r = await recordCall(evt({ type: "call.ended", status: "ended", durationSec: "abc" as never }));
  assert.ok(r);
  assert.deepEqual(r.message.call, { status: "ended", durationSec: null });
});

test("published message.created for a call carries kind call and call.status", async () => {
  const e = evt({ type: "call.ended", status: "ended", durationSec: 30, callerId: "s1", calleeId: "b1" });
  await handleMediaEvent(Buffer.from(JSON.stringify(e)));
  assert.equal(captured.length, 1);
  const p = captured[0];
  assert.equal(p.type, "message.created");
  assert.equal(p.senderId, "s1");
  assert.equal(p.recipientId, "b1");
  assert.equal(p.message.kind, "call");
  assert.deepEqual(p.message.call, { status: "ended", durationSec: 30 });
  assert.equal(p.message.senderRole, "shop");
  // Redelivery publishes nothing.
  await handleMediaEvent(Buffer.from(JSON.stringify(e)));
  assert.equal(captured.length, 1);
});

test("listMessages returns kind and call for call messages, kind text for old messages", async () => {
  await recordCall(evt());
  const list = await listMessages("s1", convId);
  assert.equal(list.ok, true);
  const msgs = (list as { messages: any[] }).messages;
  assert.equal(msgs[0].kind, "text");
  assert.equal(msgs[0].call, undefined);
  assert.equal(msgs[1].kind, "call");
  assert.deepEqual(msgs[1].call, { status: "missed", durationSec: null });
});
