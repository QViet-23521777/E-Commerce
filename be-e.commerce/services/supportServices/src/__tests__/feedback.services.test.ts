import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { createFeedback, listFeedback, updateFeedback } from "../services/feedback.services";

const UNKNOWN_ID = "00000000-0000-7000-8000-000000000000";

before(setupTestDb);
beforeEach(() => resetTables("feedback"));
after(teardownTestDb);

const base = { subject: "Late order", message: "Still waiting" };

test("createFeedback returns null without subject or message", async () => {
  assert.equal(await createFeedback(null, { message: "x" }), null);
  assert.equal(await createFeedback(null, { subject: "x", message: "  " }), null);
});

test("createFeedback fills defaults and returns the public shape", async () => {
  const f = await createFeedback("user-1", base);
  assert.deepEqual(Object.keys(f!).sort(), [
    "author", "createdAt", "email", "id", "message", "rating",
    "reply", "status", "subject", "updatedAt", "urgent",
  ]);
  assert.equal(f!.author, "Anonymous");
  assert.equal(f!.email, "");
  assert.equal(f!.status, "open");
  assert.equal(f!.reply, "");
  assert.ok(f!.createdAt instanceof Date);
});

test("createFeedback clamps rating and flags low ratings as urgent", async () => {
  const high = await createFeedback(null, { ...base, rating: 9 });
  const low = await createFeedback(null, { ...base, rating: 2 });
  const junk = await createFeedback(null, { ...base, rating: "abc" as unknown as number });
  assert.deepEqual([high!.rating, high!.urgent], [5, false]);
  assert.deepEqual([low!.rating, low!.urgent], [2, true]);
  assert.deepEqual([junk!.rating, junk!.urgent], [0, false]);
});

test("listFeedback is newest first and filters by status", async () => {
  const a = await createFeedback(null, { ...base, subject: "A" });
  const b = await createFeedback(null, { ...base, subject: "B" });
  await updateFeedback(a!.id, { status: "resolved" });

  assert.deepEqual((await listFeedback()).map((f) => f.subject), ["B", "A"]);
  assert.deepEqual((await listFeedback("resolved")).map((f) => f.subject), ["A"]);
  assert.deepEqual((await listFeedback("bogus")).map((f) => f.id), [b!.id, a!.id]);
});

test("updateFeedback resolves and stores a trimmed reply", async () => {
  const f = await createFeedback(null, base);
  const u = await updateFeedback(f!.id, { status: "resolved", reply: "  Refunded  " });
  assert.equal(u!.status, "resolved");
  assert.equal(u!.reply, "Refunded");
});

test("updateFeedback returns null for empty patch, bad id or unknown id", async () => {
  const f = await createFeedback(null, base);
  assert.equal(await updateFeedback(f!.id, { status: "bogus" }), null);
  assert.equal(await updateFeedback("65f1a2b3c4d5e6f708192a3b", { status: "resolved" }), null);
  assert.equal(await updateFeedback(UNKNOWN_ID, { status: "resolved" }), null);
});
