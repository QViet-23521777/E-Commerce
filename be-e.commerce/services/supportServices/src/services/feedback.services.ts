import { desc, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { feedback } from "../db/schema";
import { guardDb, hasNul, isUuid } from "../db/pgErrors";
import { ValidationError } from "../utils/text";

export type FeedbackInput = {
  author?: string;
  email?: string;
  subject?: string;
  message?: string;
  rating?: number;
};

type FeedbackRow = typeof feedback.$inferSelect;
type FeedbackStatus = FeedbackRow["status"];

const asStatus = (s: unknown): FeedbackStatus | undefined =>
  s === "open" || s === "resolved" ? s : undefined;

const view = (row: FeedbackRow) => ({
  id: row.id,
  author: row.author,
  email: row.email,
  subject: row.subject,
  message: row.message,
  rating: row.rating,
  status: row.status,
  urgent: row.urgent,
  reply: row.reply ?? "",
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

/** Create a feedback entry. Urgent is derived from a low rating. */
export const createFeedback = guardDb(async (userId: string | null, input: FeedbackInput) => {
  // Free text has no length cap, but Postgres text rejects NUL.
  if ([input.author, input.email, input.subject, input.message].some(hasNul)) {
    throw new ValidationError("Invalid feedback");
  }
  const subject = String(input.subject || "").trim();
  const message = String(input.message || "").trim();
  if (!subject || !message) return null;

  const rating = Math.max(0, Math.min(5, Math.floor(Number(input.rating) || 0)));
  const [row] = await getDb()
    .insert(feedback)
    .values({
      userId: userId || null,
      author: String(input.author || "Anonymous").trim() || "Anonymous",
      email: String(input.email || "").trim(),
      subject,
      message,
      rating,
      status: "open",
      urgent: rating > 0 && rating <= 2,
    })
    .returning();
  return view(row);
});

/** List feedback, newest first, optionally filtered by status. */
export const listFeedback = guardDb(async (status?: string) => {
  const s = asStatus(status);
  const rows = await getDb()
    .select()
    .from(feedback)
    .where(s ? eq(feedback.status, s) : undefined)
    .orderBy(desc(feedback.createdAt), desc(feedback.id));
  return rows.map(view);
});

/** Patch a feedback entry: resolve/reopen and/or set a reply. */
export const updateFeedback = guardDb(async (
  id: string,
  patch: { status?: string; reply?: string },
) => {
  if (hasNul(patch.reply)) throw new ValidationError("Invalid feedback");
  const set: Partial<typeof feedback.$inferInsert> = {};
  const s = asStatus(patch.status);
  if (s) set.status = s;
  if (typeof patch.reply === "string") set.reply = patch.reply.trim();
  if (Object.keys(set).length === 0) return null;
  if (!isUuid(id)) return null;

  const [row] = await getDb()
    .update(feedback)
    .set(set)
    .where(eq(feedback.id, id))
    .returning();
  return row ? view(row) : null;
});
