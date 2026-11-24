import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import {
  listConversations,
  listMessages,
  markRead,
  sendMessage,
  SendInput,
} from "../services/chat.services";

const send = async (input: SendInput) => {
  const r = await sendMessage(input);
  assert.equal(r.ok, true, JSON.stringify(r));
  return r as Extract<typeof r, { ok: true }>;
};

const msgs = async (userId: string, convId: string, after?: string) => {
  const r = await listMessages(userId, convId, after);
  assert.equal(r.ok, true, JSON.stringify(r));
  return (r as Extract<typeof r, { ok: true }>).messages;
};

const BAD_ID = { ok: false, status: 400, message: "conversationId không hợp lệ" };
const NOT_FOUND = { ok: false, status: 404, message: "Không tìm thấy hội thoại" };
const FORBIDDEN = { ok: false, status: 403, message: "Không có quyền truy cập hội thoại" };

before(setupTestDb);
beforeEach(() => resetTables("messages", "conversations"));
after(teardownTestDb);

test("listConversations shows each side its own view", async () => {
  const s = await send({
    userId: "b1",
    shopId: "s1",
    shopName: "Shop A",
    shopAvatar: "a.png",
    buyerName: "Bob",
    text: "hi",
  });
  const [buyerView] = await listConversations("b1");
  assert.deepEqual(Object.keys(buyerView), [
    "id",
    "otherId",
    "otherName",
    "otherAvatar",
    "lastMessage",
    "lastSenderRole",
    "lastMessageAt",
    "unread",
    "perspective",
  ]);
  assert.deepEqual(buyerView, {
    id: s.conversationId,
    otherId: "s1",
    otherName: "Shop A",
    otherAvatar: "a.png",
    lastMessage: "hi",
    lastSenderRole: "buyer",
    lastMessageAt: buyerView.lastMessageAt,
    unread: 0,
    perspective: "buyer",
  });
  assert.ok(buyerView.lastMessageAt instanceof Date);
  const [shopView] = await listConversations("s1");
  assert.equal(shopView.otherId, "b1");
  assert.equal(shopView.otherName, "Bob");
  assert.equal(shopView.otherAvatar, "");
  assert.equal(shopView.unread, 1);
  assert.equal(shopView.perspective, "shop");
});

test("listConversations sorts by latest message first", async () => {
  await send({ userId: "b1", shopId: "s1", text: "1" });
  await send({ userId: "b1", shopId: "s2", text: "2" });
  await send({ userId: "b1", shopId: "s1", text: "3" });
  const list = await listConversations("b1");
  assert.deepEqual(list.map((c) => c.otherId), ["s1", "s2"]);
  assert.deepEqual(await listConversations("nobody"), []);
});

test("listMessages returns messages in send order", async () => {
  const a = await send({
    userId: "b1",
    shopId: "s1",
    text: "1",
    productRef: { productId: "p1", name: "A" },
  });
  await send({ userId: "s1", conversationId: a.conversationId, text: "2" });
  await send({ userId: "b1", shopId: "s1", text: "3" });
  const list = await msgs("b1", a.conversationId);
  assert.deepEqual(list.map((m) => m.text), ["1", "2", "3"]);
  assert.deepEqual(list[0].productRef, { productId: "p1", name: "A", image: "", price: 0 });
  assert.ok(!JSON.stringify(list[1]).includes("productRef"));
});

test("listMessages after a cursor returns only newer messages", async () => {
  const a = await send({ userId: "b1", shopId: "s1", text: "1" });
  await send({ userId: "b1", shopId: "s1", text: "2" });
  const c = await send({ userId: "b1", shopId: "s1", text: "3" });
  const id = a.conversationId;
  assert.deepEqual((await msgs("b1", id, a.message.id)).map((m) => m.text), ["2", "3"]);
  assert.deepEqual(await msgs("b1", id, c.message.id), []);
  assert.equal((await msgs("b1", id, "garbage")).length, 3);
  assert.equal((await msgs("b1", id, "000000000000000000000000")).length, 3);
});

test("listMessages guards the conversation id", async () => {
  const a = await send({ userId: "b1", shopId: "s1", text: "1" });
  assert.deepEqual(await listMessages("b1", "not-an-id"), BAD_ID);
  assert.deepEqual(await listMessages("b1", randomUUID()), NOT_FOUND);
  assert.deepEqual(await listMessages("x9", a.conversationId), FORBIDDEN);
});

test("markRead zeroes only the caller's side", async () => {
  const a = await send({ userId: "b1", shopId: "s1", text: "1" });
  await send({ userId: "b1", shopId: "s1", text: "2" });
  await send({ userId: "s1", conversationId: a.conversationId, text: "3" });
  assert.deepEqual(await markRead("s1", a.conversationId), { ok: true });
  assert.equal((await listConversations("s1"))[0].unread, 0);
  assert.equal((await listConversations("b1"))[0].unread, 1);
});

test("markRead guards like listMessages", async () => {
  const a = await send({ userId: "b1", shopId: "s1", text: "1" });
  assert.deepEqual(await markRead("b1", "not-an-id"), BAD_ID);
  assert.deepEqual(await markRead("b1", randomUUID()), NOT_FOUND);
  assert.deepEqual(await markRead("x9", a.conversationId), FORBIDDEN);
  assert.equal((await listConversations("s1"))[0].unread, 1);
});
