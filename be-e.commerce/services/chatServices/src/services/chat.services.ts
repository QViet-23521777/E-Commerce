import { Types } from "mongoose";
import { and, eq, sql } from "drizzle-orm";
import { Conversation } from "../models/conversation.model";
import { Message } from "../models/message.model";
import { getDb } from "../db/client";
import { conversations, messages, ProductRef, SenderRole } from "../db/schema";
import { isUuid } from "../db/pgErrors";

type IProductRef = ProductRef;

const PREVIEW_LEN = 120;

export type ConversationView = {
  id: string;
  otherId: string;
  otherName: string;
  otherAvatar: string;
  lastMessage: string;
  lastSenderRole: SenderRole;
  lastMessageAt: Date;
  unread: number;
  perspective: SenderRole;
};

export type MessageView = {
  id: string;
  senderRole: SenderRole;
  text: string;
  productRef?: IProductRef;
  createdAt: Date;
};

const sideOf = (conv: { buyerId: string; shopId: string }, userId: string): SenderRole | null => {
  if (conv.buyerId === userId) return "buyer";
  if (conv.shopId === userId) return "shop";
  return null;
};

// Mongo-backed reads (listMessages) until they move to Postgres.
const legacyToMessageView = (m: any): MessageView => ({
  id: String(m._id),
  senderRole: m.senderRole,
  text: m.text,
  productRef: m.productRef,
  createdAt: m.createdAt,
});

type MessageRow = typeof messages.$inferSelect;

// productRef is stored as four flat columns; rebuild the block (same key order
// as before). No product → undefined, so the key drops out of the JSON.
const toMessageView = (m: MessageRow): MessageView => ({
  id: m.id,
  senderRole: m.senderRole,
  text: m.text,
  productRef:
    m.productRefProductId !== null
      ? {
          productId: m.productRefProductId,
          name: m.productRefName ?? "",
          image: m.productRefImage ?? "",
          price: m.productRefPrice ?? 0,
        }
      : undefined,
  createdAt: m.createdAt,
});

/** The conversation row, or null. Callers check isUuid(id) first. */
const findConversation = async (id: string) => {
  const [row] = await getDb()
    .select()
    .from(conversations)
    .where(eq(conversations.id, id))
    .limit(1);
  return row ?? null;
};

// VND amount: non-negative integer that fits a bigint column.
const money = (v: unknown) =>
  Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(Number(v) || 0)));

// Mongoose cast numbers to strings for String paths.
const asText = (v: unknown): string | null =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : null;

/**
 * Validate the optional product attachment. Absent → null; productId and name
 * required (stored as sent, not trimmed); unknown keys dropped.
 */
const parseProductRef = (raw: unknown): ProductRef | null | "invalid" => {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) return "invalid";
  const r = raw as Record<string, unknown>;
  const productId = asText(r.productId);
  const name = asText(r.name);
  if (!productId?.trim() || !name?.trim()) return "invalid";
  return {
    productId,
    name,
    image: typeof r.image === "string" ? r.image : "",
    price: money(r.price),
  };
};

/** List the conversations the user participates in, from their perspective. */
export const listConversations = async (userId: string): Promise<ConversationView[]> => {
  const convs = await Conversation.find({
    $or: [{ buyerId: userId }, { shopId: userId }],
  })
    .sort({ lastMessageAt: -1 })
    .lean();

  return convs.map((c) => {
    const perspective: SenderRole = c.buyerId === userId ? "buyer" : "shop";
    const isBuyer = perspective === "buyer";
    return {
      id: String(c._id),
      otherId: isBuyer ? c.shopId : c.buyerId,
      otherName: isBuyer ? c.shopName : c.buyerName,
      otherAvatar: isBuyer ? c.shopAvatar || "" : "",
      lastMessage: c.lastMessage,
      lastSenderRole: c.lastSenderRole,
      lastMessageAt: c.lastMessageAt,
      unread: isBuyer ? c.unreadBuyer : c.unreadShop,
      perspective,
    };
  });
};

export type SendInput = {
  userId: string;
  // reply path
  conversationId?: string;
  // buyer-initiated path
  shopId?: string;
  shopName?: string;
  shopAvatar?: string;
  buyerName?: string;
  text: string;
  // Raw request body value — validated by parseProductRef.
  productRef?: unknown;
};

export type SendResult =
  | { ok: true; conversationId: string; message: MessageView }
  | { ok: false; status: number; message: string };

export const sendMessage = async (input: SendInput): Promise<SendResult> => {
  const { userId, text } = input;
  if (typeof text !== "string" || !text.trim()) {
    return { ok: false, status: 400, message: "text là bắt buộc" };
  }
  const productRef = parseProductRef(input.productRef);
  if (productRef === "invalid") {
    return { ok: false, status: 400, message: "productRef không hợp lệ" };
  }

  const conversationId = input.conversationId;
  const shopId = input.shopId;
  if (conversationId) {
    if (!isUuid(conversationId)) {
      return { ok: false, status: 400, message: "conversationId không hợp lệ" };
    }
  } else {
    // Buyer initiating a conversation with a shop.
    if (!shopId) {
      return { ok: false, status: 400, message: "shopId là bắt buộc khi tạo hội thoại mới" };
    }
    if (shopId === userId) {
      return { ok: false, status: 400, message: "Không thể tự nhắn tin cho chính mình" };
    }
  }

  const trimmed = text.trim();

  // Find/create the conversation, append the message and bump the preview +
  // unread counter atomically. now() is fixed per transaction, so the
  // conversation's last_message_at equals the message's created_at.
  return getDb().transaction(async (tx): Promise<SendResult> => {
    let convId: string;
    let senderRole: SenderRole;

    if (conversationId) {
      const [conv] = await tx
        .select()
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .limit(1);
      if (!conv) return { ok: false, status: 404, message: "Không tìm thấy hội thoại" };
      const side = sideOf(conv, userId);
      if (!side) return { ok: false, status: 403, message: "Không có quyền truy cập hội thoại" };
      convId = conv.id;
      senderRole = side;
    } else {
      // Names are only written on insert (was $setOnInsert).
      await tx
        .insert(conversations)
        .values({
          buyerId: userId,
          shopId: shopId!,
          buyerName: input.buyerName || "Customer",
          shopName: input.shopName || "Shop",
          shopAvatar: input.shopAvatar || "",
        })
        .onConflictDoNothing({ target: [conversations.buyerId, conversations.shopId] });
      const [conv] = await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(and(eq(conversations.buyerId, userId), eq(conversations.shopId, shopId!)))
        .limit(1);
      convId = conv.id;
      senderRole = "buyer";
    }

    const [message] = await tx
      .insert(messages)
      .values({
        conversationId: convId,
        senderRole,
        senderId: userId,
        text: trimmed,
        productRefProductId: productRef?.productId ?? null,
        productRefName: productRef?.name ?? null,
        productRefImage: productRef?.image ?? null,
        productRefPrice: productRef?.price ?? null,
      })
      .returning();

    await tx
      .update(conversations)
      .set({
        lastMessage: trimmed.slice(0, PREVIEW_LEN),
        lastSenderRole: senderRole,
        lastMessageAt: sql`now()`,
        // was $inc
        ...(senderRole === "buyer"
          ? { unreadShop: sql`${conversations.unreadShop} + 1` }
          : { unreadBuyer: sql`${conversations.unreadBuyer} + 1` }),
      })
      .where(eq(conversations.id, convId));

    return { ok: true, conversationId: convId, message: toMessageView(message) };
  });
};

export type ListMessagesResult =
  | { ok: true; messages: MessageView[] }
  | { ok: false; status: number; message: string };

export const listMessages = async (
  userId: string,
  conversationId: string,
  after?: string,
): Promise<ListMessagesResult> => {
  if (!Types.ObjectId.isValid(conversationId)) {
    return { ok: false, status: 400, message: "conversationId không hợp lệ" };
  }
  const conv = await Conversation.findById(conversationId).lean();
  if (!conv) return { ok: false, status: 404, message: "Không tìm thấy hội thoại" };
  if (!sideOf(conv, userId)) {
    return { ok: false, status: 403, message: "Không có quyền truy cập hội thoại" };
  }

  const query: Record<string, unknown> = { conversationId: conv._id };
  if (after && Types.ObjectId.isValid(after)) {
    query._id = { $gt: new Types.ObjectId(after) };
  }
  const docs = await Message.find(query).sort({ _id: 1 }).lean();
  return { ok: true, messages: docs.map(legacyToMessageView) };
};

export type ReadResult =
  | { ok: true }
  | { ok: false; status: number; message: string };

/** Zero the caller's unread count on a conversation. */
export const markRead = async (userId: string, conversationId: string): Promise<ReadResult> => {
  if (!Types.ObjectId.isValid(conversationId)) {
    return { ok: false, status: 400, message: "conversationId không hợp lệ" };
  }
  const conv = await Conversation.findById(conversationId).lean();
  if (!conv) return { ok: false, status: 404, message: "Không tìm thấy hội thoại" };
  const side = sideOf(conv, userId);
  if (!side) return { ok: false, status: 403, message: "Không có quyền truy cập hội thoại" };

  const update = side === "buyer" ? { unreadBuyer: 0 } : { unreadShop: 0 };
  await Conversation.updateOne({ _id: conv._id }, { $set: update });
  return { ok: true };
};
