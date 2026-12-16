import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export type SenderRole = "buyer" | "shop";

export type ProductRef = {
  productId: string;
  name: string;
  image?: string;
  price?: number;
};

const SENDER_ROLES = ["buyer", "shop"] as const;
const MESSAGE_KINDS = ["text", "call"] as const;

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    // DB clock (same as defaultNow), not the app clock.
    .$onUpdate(() => sql`now()`),
});

// One conversation per buyer<->shop pair. buyer_id / shop_id are
// cross-service ids (user-service) — text, no FK.
export const conversations = pgTable(
  "conversations",
  {
    id: id(),
    buyerId: text("buyer_id").notNull(),
    shopId: text("shop_id").notNull(),
    buyerName: text("buyer_name").notNull().default("Customer"),
    shopName: text("shop_name").notNull().default("Shop"),
    shopAvatar: text("shop_avatar").notNull().default(""),
    lastMessage: text("last_message").notNull().default(""),
    lastSenderRole: text("last_sender_role", { enum: SENDER_ROLES }).notNull().default("buyer"),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
    unreadBuyer: integer("unread_buyer").notNull().default(0),
    unreadShop: integer("unread_shop").notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    unique("conversations_buyer_shop").on(t.buyerId, t.shopId),
    index("conversations_shop_last_idx").on(t.shopId, t.lastMessageAt.desc()),
    index("conversations_buyer_last_idx").on(t.buyerId, t.lastMessageAt.desc()),
    check("conversations_last_sender_role_valid", sql`${t.lastSenderRole} in ('buyer', 'shop')`),
    check("conversations_unread_nonneg", sql`${t.unreadBuyer} >= 0 and ${t.unreadShop} >= 0`),
  ],
);

// Message ids are uuidv7 (time-ordered), so `id > after` is the polling cursor.
// productRef is stored flat and reassembled on read.
export const messages = pgTable(
  "messages",
  {
    id: id(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    senderRole: text("sender_role", { enum: SENDER_ROLES }).notNull(),
    senderId: text("sender_id").notNull(),
    text: text("text").notNull(),
    productRefProductId: text("product_ref_product_id"),
    productRefName: text("product_ref_name"),
    productRefImage: text("product_ref_image"),
    productRefPrice: bigint("product_ref_price", { mode: "number" }),
    kind: text("kind", { enum: MESSAGE_KINDS }).notNull().default("text"),
    // media-service call id; unique so a redelivered call event inserts once.
    callId: text("call_id"),
    callStatus: text("call_status"),
    callDurationSec: integer("call_duration_sec"),
    ...timestamps(),
  },
  (t) => [
    index("messages_conversation_id_idx").on(t.conversationId, t.id),
    unique("messages_call_id_unique").on(t.callId),
    check("messages_kind_valid", sql`${t.kind} in ('text', 'call')`),
    check("messages_sender_role_valid", sql`${t.senderRole} in ('buyer', 'shop')`),
    check(
      "messages_product_ref_price_nonneg",
      sql`${t.productRefPrice} is null or ${t.productRefPrice} >= 0`,
    ),
  ],
);
