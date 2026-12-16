import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { setupTestDb, resetTables, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { calls, liveSessions, liveMessages } from "../db/schema";

before(() => setupTestDb());
beforeEach(() => resetTables("calls", "live_sessions", "live_messages"));
after(() => teardownTestDb());

test("migrations create calls", async () => {
  const [row] = await getDb()
    .insert(calls)
    .values({ conversationId: "c1", callerId: "u1", calleeId: "u2", status: "ringing" })
    .returning();
  const [found] = await getDb().select().from(calls).where(eq(calls.id, row.id));
  assert.ok(found.createdAt instanceof Date);
  assert.equal(found.durationSec, null);
  assert.equal(found.callerName, "");
});

test("status check rejects unknown values", async () => {
  await assert.rejects(
    getDb()
      .insert(calls)
      .values({ conversationId: "c1", callerId: "u1", calleeId: "u2", status: "talking" }),
  );
});

test("live_sessions and live_messages exist with defaults", async () => {
  const [s] = await getDb()
    .insert(liveSessions)
    .values({ sellerId: "u1", sellerName: "Shop", title: "T" })
    .returning();
  assert.equal(s.status, "scheduled");
  assert.equal(s.voucherSynced, true);
  const id = "11111111-1111-4111-8111-111111111111";
  const [m] = await getDb()
    .insert(liveMessages)
    .values({ id, sessionId: s.id, userId: "u2", userName: "A", text: "hi" })
    .returning();
  assert.equal(m.id, id);
  assert.ok(m.createdAt instanceof Date);
});

test("live_sessions status check rejects unknown values", async () => {
  await assert.rejects(
    getDb().insert(liveSessions).values({ sellerId: "u1", sellerName: "Shop", title: "T", status: "paused" }),
  );
});
