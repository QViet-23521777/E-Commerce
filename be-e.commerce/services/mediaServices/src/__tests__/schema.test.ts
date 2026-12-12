import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { setupTestDb, resetTables, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { calls } from "../db/schema";

before(() => setupTestDb());
beforeEach(() => resetTables("calls"));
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
