import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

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
