import { and, asc, desc, eq, gt, or, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { conversations, messages, ProductRef, SenderRole } from "../db/schema";
import { guardDb, hasNul, isUuid } from "../db/pgErrors";
import { isStorableText } from "../utils/text";
import type { MediaEvent } from "../events/consumer";

// Optional display string: absent is fine, otherwise a string without NUL
// (Postgres text rejects NUL; a number or object is not a name — T7).
const badOptionalText = (v: unknown) =>
  v !== undefined && v !== null && (typeof v !== "string" || hasNul(v));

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
  kind: "text" | "call";
  call?: { status: string; durationSec: number | null };
  productRef?: IProductRef;
  createdAt: Date;
};

const sideOf = (conv: { buyerId: string; shopId: string }, userId: string): SenderRole | null => {
  if (conv.buyerId === userId) return "buyer";
  if (conv.shopId === userId) return "shop";
  return null;
};

type MessageRow = typeof messages.$inferSelect;

// productRef is stored as four flat columns; rebuild the block (same key order
// as before). No product → undefined, so the key drops out of the JSON.
const toMessageView = (m: MessageRow): MessageView => ({
  id: m.id,
  senderRole: m.senderRole,
  text: m.text,
  kind: m.kind,
  ...(m.kind === "call" && { call: { status: m.callStatus ?? "", durationSec: m.callDurationSec } }),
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
  typeof v === "string" ? (hasNul(v) ? null : v) : typeof v === "number" ? String(v) : null;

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
    image: typeof r.image === "string" && !hasNul(r.image) ? r.image : "",
    price: money(r.price),
  };
};

/** List the conversations the user participates in, from their perspective. */
export const listConversations = guardDb(async (userId: string): Promise<ConversationView[]> => {
  const convs = await getDb()
    .select()
    .from(conversations)
    .where(or(eq(conversations.buyerId, userId), eq(conversations.shopId, userId)))
    // id breaks ties so the order is stable.
    .orderBy(desc(conversations.lastMessageAt), desc(conversations.id));

  return convs.map((c) => {
    const perspective: SenderRole = c.buyerId === userId ? "buyer" : "shop";
    const isBuyer = perspective === "buyer";
    return {
      id: c.id,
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
});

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
  | { ok: true; conversationId: string; recipientId: string; message: MessageView }
  | { ok: false; status: number; message: string };

export const sendMessage = guardDb(async (input: SendInput): Promise<SendResult> => {
  const { userId, text } = input;
  if (typeof text !== "string" || !text.trim()) {
    return { ok: false, status: 400, message: "text là bắt buộc" };
  }
  // Free text: no length cap, but no NUL (T2).
  if (hasNul(text)) return { ok: false, status: 400, message: "text không hợp lệ" };
  if (badOptionalText(input.shopName)) return { ok: false, status: 400, message: "shopName không hợp lệ" };
  if (badOptionalText(input.buyerName)) return { ok: false, status: 400, message: "buyerName không hợp lệ" };
  if (badOptionalText(input.shopAvatar)) return { ok: false, status: 400, message: "shopAvatar không hợp lệ" };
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
    if (shopId === undefined || shopId === null || shopId === "") {
      return { ok: false, status: 400, message: "shopId là bắt buộc khi tạo hội thoại mới" };
    }
    // A number (5) used to be accepted and dodge the self-message check (T7).
    if (!isStorableText(shopId)) {
      return { ok: false, status: 400, message: "shopId không hợp lệ" };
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
    let recipientId: string;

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
      recipientId = side === "buyer" ? conv.shopId : conv.buyerId;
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
      recipientId = shopId!;
    }

    // Update the conversation FIRST: it takes the row lock, so the message id
    // (uuidv7, generated at insert) is assigned while we hold it. Per
    // conversation, id order then equals commit order and an `after` poll can
    // never skip a message that commits late.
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

    return { ok: true, conversationId: convId, recipientId, message: toMessageView(message) };
  });
});

export type ListMessagesResult =
  | { ok: true; messages: MessageView[] }
  | { ok: false; status: number; message: string };

export const listMessages = guardDb(async (
  userId: string,
  conversationId: string,
  after?: string,
): Promise<ListMessagesResult> => {
  if (!isUuid(conversationId)) {
    return { ok: false, status: 400, message: "conversationId không hợp lệ" };
  }
  const conv = await findConversation(conversationId);
  if (!conv) return { ok: false, status: 404, message: "Không tìm thấy hội thoại" };
  if (!sideOf(conv, userId)) {
    return { ok: false, status: 403, message: "Không có quyền truy cập hội thoại" };
  }

  // uuidv7 ids grow with time, so `id > after` is the polling cursor (was
  // `_id > ObjectId`). An unusable cursor is ignored, as before.
  const rows = await getDb()
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conv.id),
        isUuid(after) ? gt(messages.id, after) : undefined,
      ),
    )
    .orderBy(asc(messages.id));
  return { ok: true, messages: rows.map(toMessageView) };
});

export type ReadResult =
  | { ok: true }
  | { ok: false; status: number; message: string };

/** Zero the caller's unread count on a conversation. */
export const markRead = guardDb(async (userId: string, conversationId: string): Promise<ReadResult> => {
  if (!isUuid(conversationId)) {
    return { ok: false, status: 400, message: "conversationId không hợp lệ" };
  }
  const conv = await findConversation(conversationId);
  if (!conv) return { ok: false, status: 404, message: "Không tìm thấy hội thoại" };
  const side = sideOf(conv, userId);
  if (!side) return { ok: false, status: 403, message: "Không có quyền truy cập hội thoại" };

  await getDb()
    .update(conversations)
    .set(side === "buyer" ? { unreadBuyer: 0 } : { unreadShop: 0 })
    .where(eq(conversations.id, conv.id));
  return { ok: true };
});

/** The conversation's participants for media-service, or null (also for a non-UUID id). */
export const getConversationParties = guardDb(async (id: string) => {
  if (!isUuid(id)) return null;
  const conv = await findConversation(id);
  if (!conv) return null;
  return {
    buyerId: conv.buyerId,
    shopId: conv.shopId,
    buyerName: conv.buyerName,
    shopName: conv.shopName,
  };
});

/** The preview / chat-bubble text for a finished call. */
export const callSummary = (status: string, durationSec: number | null): string => {
  switch (status) {
    case "missed":
      return "Cuộc gọi nhỡ";
    case "rejected":
      return "Cuộc gọi bị từ chối";
    case "cancelled":
      return "Cuộc gọi đã huỷ";
    default: {
      const s = Math.max(0, durationSec ?? 0);
      return s < 60 ? `Cuộc gọi video · ${s} giây` : `Cuộc gọi video · ${Math.floor(s / 60)} phút`;
    }
  }
};

const FINAL_STATUS: Record<string, string> = {
  "call.missed": "missed",
  "call.rejected": "rejected",
  "call.cancelled": "cancelled",
  "call.ended": "ended",
};

export type RecordCallResult = {
  inserted: boolean;
  recipientId: string;
  message: MessageView;
} | null;

/**
 * Writes a finished call into the conversation as a call message. Idempotent per
 * callId: a redelivery inserts nothing and leaves the conversation untouched.
 * Null for a non-final event or an unknown conversation. DB errors are rethrown.
 */
export const recordCall = guardDb(async (e: MediaEvent): Promise<RecordCallResult> => {
  const status = FINAL_STATUS[e.type];
  if (!status || !isUuid(e.conversationId)) return null;
  // A malformed duration must not make this a poison message: use it only when a non-negative integer.
  const rawDuration: unknown = e.durationSec;
  const durationSec =
    status === "ended" && Number.isInteger(rawDuration) && (rawDuration as number) >= 0
      ? (rawDuration as number)
      : null;
  const summary = callSummary(status, durationSec);

  return getDb().transaction(async (tx): Promise<RecordCallResult> => {
    // Lock the conversation first so the uuidv7 message id is assigned while we hold it
    // (same ordering invariant as sendMessage).
    const [conv] = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.id, e.conversationId))
      .for("update");
    if (!conv) return null;
    const senderRole = sideOf(conv, e.callerId);
    if (!senderRole) {
      console.warn(`[chat] call ${e.callId}: caller is not in conversation ${conv.id}; skipped`);
      return null;
    }
    const recipientId = senderRole === "buyer" ? conv.shopId : conv.buyerId;

    const [row] = await tx
      .insert(messages)
      .values({
        conversationId: conv.id,
        senderRole,
        senderId: e.callerId,
        text: summary,
        kind: "call",
        callId: e.callId,
        callStatus: status,
        callDurationSec: durationSec,
      })
      .onConflictDoNothing({ target: messages.callId })
      .returning();

    if (!row) {
      const [existing] = await tx.select().from(messages).where(eq(messages.callId, e.callId)).limit(1);
      if (!existing) return null;
      return { inserted: false, recipientId, message: toMessageView(existing) };
    }

    await tx
      .update(conversations)
      .set({
        lastMessage: summary,
        lastSenderRole: senderRole,
        lastMessageAt: sql`now()`,
        ...(senderRole === "buyer"
          ? { unreadShop: sql`${conversations.unreadShop} + 1` }
          : { unreadBuyer: sql`${conversations.unreadBuyer} + 1` }),
      })
      .where(eq(conversations.id, conv.id));
    return { inserted: true, recipientId, message: toMessageView(row) };
  });
});
