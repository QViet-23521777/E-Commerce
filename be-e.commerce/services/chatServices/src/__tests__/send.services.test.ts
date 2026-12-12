import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { conversations } from "../db/schema";
import { isUuid } from "../db/pgErrors";
import { sendMessage } from "../services/chat.services";

const count = async (table: "conversations" | "messages") => {
  const res = await getDb().execute(sql.raw(`select count(*)::int as n from ${table}`));
  return (res.rows[0] as { n: number }).n;
};

const convRow = async (id: string) => {
  const [row] = await getDb().select().from(conversations).where(eq(conversations.id, id));
  return row;
};

const ok = <T extends { ok: boolean }>(r: T) => {
  assert.equal(r.ok, true, JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
};

before(setupTestDb);
beforeEach(() => resetTables("messages", "conversations"));
after(teardownTestDb);

test("rejects empty or non-string text", async () => {
  const err = { ok: false, status: 400, message: "text là bắt buộc" };
  assert.deepEqual(await sendMessage({ userId: "b1", shopId: "s1", text: "   " }), err);
  assert.deepEqual(await sendMessage({ userId: "b1", shopId: "s1", text: 5 as any }), err);
});

test("a buyer starts a conversation with a shop", async () => {
  const r = ok(
    await sendMessage({
      userId: "b1",
      shopId: "s1",
      shopName: "Shop A",
      shopAvatar: "a.png",
      buyerName: "Bob",
      text: " hi ",
    }),
  );
  assert.equal(isUuid(r.conversationId), true);
  assert.deepEqual(r.message, {
    id: r.message.id,
    senderRole: "buyer",
    text: "hi",
    kind: "text",
    productRef: undefined,
    createdAt: r.message.createdAt,
  });
  assert.ok(r.message.createdAt instanceof Date);
  const conv = await convRow(r.conversationId);
  assert.equal(conv.buyerName, "Bob");
  assert.equal(conv.shopName, "Shop A");
  assert.equal(conv.lastMessage, "hi");
  assert.equal(conv.lastSenderRole, "buyer");
  assert.equal(conv.unreadShop, 1);
  assert.equal(conv.unreadBuyer, 0);
  assert.equal(conv.lastMessageAt.getTime(), r.message.createdAt.getTime());
});

test("missing names fall back to defaults", async () => {
  const r = ok(await sendMessage({ userId: "b1", shopId: "s1", text: "hi" }));
  const conv = await convRow(r.conversationId);
  assert.equal(conv.shopName, "Shop");
  assert.equal(conv.buyerName, "Customer");
  assert.equal(conv.shopAvatar, "");
});

test("a second buyer message reuses the conversation and keeps the original names", async () => {
  const a = ok(await sendMessage({ userId: "b1", shopId: "s1", shopName: "Shop A", text: "1" }));
  const b = ok(await sendMessage({ userId: "b1", shopId: "s1", shopName: "Other", text: "2" }));
  assert.equal(b.conversationId, a.conversationId);
  const conv = await convRow(a.conversationId);
  assert.equal(conv.shopName, "Shop A");
  assert.equal(conv.unreadShop, 2);
  assert.equal(await count("conversations"), 1);
});

test("buyer cannot message themselves", async () => {
  assert.deepEqual(await sendMessage({ userId: "b1", shopId: "b1", text: "x" }), {
    ok: false,
    status: 400,
    message: "Không thể tự nhắn tin cho chính mình",
  });
  assert.deepEqual(await sendMessage({ userId: "b1", text: "x" }), {
    ok: false,
    status: 400,
    message: "shopId là bắt buộc khi tạo hội thoại mới",
  });
});

test("the shop replies by conversationId", async () => {
  const a = ok(await sendMessage({ userId: "b1", shopId: "s1", text: "q" }));
  const r = ok(await sendMessage({ userId: "s1", conversationId: a.conversationId, text: "a" }));
  assert.equal(r.message.senderRole, "shop");
  const conv = await convRow(a.conversationId);
  assert.equal(conv.unreadBuyer, 1);
  assert.equal(conv.lastSenderRole, "shop");
});

test("bad, unknown and foreign conversation ids", async () => {
  const a = ok(await sendMessage({ userId: "b1", shopId: "s1", text: "q" }));
  assert.deepEqual(
    await sendMessage({ userId: "b1", conversationId: "000000000000000000000000", text: "x" }),
    { ok: false, status: 400, message: "conversationId không hợp lệ" },
  );
  assert.deepEqual(
    await sendMessage({ userId: "b1", conversationId: randomUUID(), text: "x" }),
    { ok: false, status: 404, message: "Không tìm thấy hội thoại" },
  );
  assert.deepEqual(
    await sendMessage({ userId: "x9", conversationId: a.conversationId, text: "x" }),
    { ok: false, status: 403, message: "Không có quyền truy cập hội thoại" },
  );
  assert.equal(await count("messages"), 1);
});

test("the preview is cut to 120 characters", async () => {
  const text = "a".repeat(200);
  const r = ok(await sendMessage({ userId: "b1", shopId: "s1", text }));
  assert.equal(r.message.text.length, 200);
  assert.equal((await convRow(r.conversationId)).lastMessage.length, 120);
});

test("productRef round-trips with key order and coerced price", async () => {
  const send = (productRef: unknown) =>
    sendMessage({ userId: "b1", shopId: "s1", text: "p", productRef: productRef as any });
  const r = ok(await send({ price: "1500.9", extra: 1, image: "i.png", name: "A", productId: "p1" }));
  assert.deepEqual(r.message.productRef, { productId: "p1", name: "A", image: "i.png", price: 1500 });
  assert.deepEqual(Object.keys(r.message.productRef!), ["productId", "name", "image", "price"]);
  assert.equal(ok(await send({ productId: "p1", name: "A", price: -3 })).message.productRef!.price, 0);
  assert.equal(
    ok(await send({ productId: "p1", name: "A", price: "1e400" })).message.productRef!.price,
    Number.MAX_SAFE_INTEGER,
  );
  assert.deepEqual(ok(await send({ productId: "p1", name: "A" })).message.productRef, {
    productId: "p1",
    name: "A",
    image: "",
    price: 0,
  });
});

test("an invalid productRef is a 400", async () => {
  const err = { ok: false, status: 400, message: "productRef không hợp lệ" };
  for (const productRef of [{ name: "A" }, { productId: "p1" }, "p1"]) {
    assert.deepEqual(
      await sendMessage({ userId: "b1", shopId: "s1", text: "p", productRef: productRef as any }),
      err,
    );
  }
  assert.equal(await count("conversations"), 0);
});

test("a message id is assigned only after the conversation lock, so ids follow commit order", async () => {
  const a = ok(await sendMessage({ userId: "b1", shopId: "s1", text: "start" }));
  let lockedId = "";
  let pending!: Promise<unknown>;
  await getDb().transaction(async (tx) => {
    // Another sender holds the conversation row lock...
    await tx.execute(sql`select id from conversations where id = ${a.conversationId} for update`);
    // ...while this send starts and must wait for it.
    pending = sendMessage({ userId: "s1", conversationId: a.conversationId, text: "late" });
    await new Promise((r) => setTimeout(r, 300));
    const res = await tx.execute(
      sql`insert into messages (conversation_id, sender_role, sender_id, text)
          values (${a.conversationId}, 'buyer', 'b1', 'locked') returning id`,
    );
    lockedId = (res.rows[0] as { id: string }).id;
  });
  const late = ok((await pending) as Awaited<ReturnType<typeof sendMessage>>);
  // The waiting send committed after the lock holder, so its id must be larger;
  // otherwise a poll between the two commits would skip the earlier-id message.
  assert.ok(late.message.id > lockedId, `${late.message.id} should be > ${lockedId}`);
});

test("concurrent first messages create one conversation", async () => {
  const [a, b] = await Promise.all([
    sendMessage({ userId: "b1", shopId: "s1", text: "x" }),
    sendMessage({ userId: "b1", shopId: "s1", text: "x" }),
  ]);
  assert.equal(ok(a).conversationId, ok(b).conversationId);
  assert.equal(await count("conversations"), 1);
  assert.equal(await count("messages"), 2);
  assert.equal((await convRow(ok(a).conversationId)).unreadShop, 2);
});

const fail = (r: any, message: string) => {
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.status, 400);
  assert.equal(r.message, message);
};

test("rejects a numeric shopId", async () => {
  fail(await sendMessage({ userId: "5", shopId: 5 as any, text: "hi" }), "shopId không hợp lệ");
  assert.equal(await count("conversations"), 0);
});

test("rejects non-string shopName and buyerName", async () => {
  fail(await sendMessage({ userId: "b1", shopId: "s1", shopName: 7 as any, text: "hi" }), "shopName không hợp lệ");
  fail(await sendMessage({ userId: "b1", shopId: "s1", buyerName: {} as any, text: "hi" }), "buyerName không hợp lệ");
  assert.equal(await count("conversations"), 0);
});

test("rejects NUL in message text", async () => {
  fail(await sendMessage({ userId: "b1", shopId: "s1", text: "hi\u0000" }), "text không hợp lệ");
  fail(await sendMessage({ userId: "b1", shopId: "s\u00001", text: "hi" }), "shopId không hợp lệ");
  assert.equal(await count("messages"), 0);
});

test("accepts message text longer than 256 characters", async () => {
  ok(await sendMessage({ userId: "b1", shopId: "s1", text: "x".repeat(400) }));
});
