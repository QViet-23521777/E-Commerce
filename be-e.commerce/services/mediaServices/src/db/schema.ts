import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const CALL_STATUSES = ["ringing", "accepted", "ended", "rejected", "missed", "cancelled"] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

export const calls = pgTable(
  "calls",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    conversationId: text("conversation_id").notNull(),
    callerId: text("caller_id").notNull(),
    calleeId: text("callee_id").notNull(),
    callerName: text("caller_name").notNull().default(""),
    calleeName: text("callee_name").notNull().default(""),
    status: text("status").notNull(),
    endReason: text("end_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    durationSec: integer("duration_sec"),
  },
  (t) => [
    check(
      "calls_status_check",
      sql`${t.status} in ('ringing','accepted','ended','rejected','missed','cancelled')`,
    ),
    index("calls_status_created_idx").on(t.status, t.createdAt),
    index("calls_caller_active_idx").on(t.callerId).where(sql`${t.status} in ('ringing','accepted')`),
    index("calls_callee_active_idx").on(t.calleeId).where(sql`${t.status} in ('ringing','accepted')`),
  ],
);

export type CallRow = typeof calls.$inferSelect;

export const LIVE_STATUSES = ["scheduled", "live", "ended"] as const;
export type LiveStatus = (typeof LIVE_STATUSES)[number];
export const LIVE_END_REASONS = ["host", "room_finished", "host_left", "stale"] as const;
export type LiveEndReason = (typeof LIVE_END_REASONS)[number];

export type PinnedProduct = {
  productId: string;
  inventoryId: string;
  sellerId: string;
  name: string;
  price: number;
  image: string;
};

export const liveSessions = pgTable(
  "live_sessions",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    sellerId: text("seller_id").notNull(),
    sellerName: text("seller_name").notNull().default("Shop"),
    title: text("title").notNull(),
    status: text("status").notNull().default("scheduled"),
    roomName: text("room_name").notNull().default(""),
    pinnedProduct: jsonb("pinned_product").$type<PinnedProduct | null>(),
    voucherCode: text("voucher_code"),
    voucherSynced: boolean("voucher_synced").notNull().default(true),
    peakViewers: integer("peak_viewers").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endReason: text("end_reason"),
  },
  (t) => [
    check("live_sessions_status_check", sql`${t.status} in ('scheduled','live','ended')`),
    index("live_sessions_status_created_idx").on(t.status, t.createdAt),
    index("live_sessions_seller_idx").on(t.sellerId, t.createdAt),
  ],
);

export const liveMessages = pgTable(
  "live_messages",
  {
    // supplied by realtime (uuid generated when the message is broadcast)
    id: uuid("id").primaryKey(),
    sessionId: uuid("session_id").notNull(),
    userId: text("user_id").notNull(),
    userName: text("user_name").notNull(),
    text: text("text").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("live_messages_session_created_idx").on(t.sessionId, t.createdAt)],
);

export type LiveSessionRow = typeof liveSessions.$inferSelect;
export type LiveMessageRow = typeof liveMessages.$inferSelect;
