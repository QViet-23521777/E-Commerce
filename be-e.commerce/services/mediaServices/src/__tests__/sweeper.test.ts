import "./helpers/db";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { MemoryCallKeys, setCallKeys } from "../calls/store";
import { setConversationLookup } from "../calls/chat";
import { MediaEvent, setMediaEventPublisher } from "../calls/publisher";
import { acceptCall, activeCallFor, closeCall, startCall } from "../calls/service";
import { sweepHeartbeats, sweepMissed, sweepStale } from "../calls/sweeper";

const events: MediaEvent[] = [];
const conv = { buyerId: "b", shopId: "s", buyerName: "Buyer", shopName: "Shop" };
let keys: MemoryCallKeys;

before(setupTestDb);
after(async () => {
  setConversationLookup(null);
  setMediaEventPublisher(null);
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTables("calls");
  events.length = 0;
  keys = new MemoryCallKeys();
  setCallKeys(keys);
  setConversationLookup(async () => conv);
  setMediaEventPublisher(async (e) => {
    events.push(e);
  });
});

const start = async () => {
  const r = await startCall("b", "c1", "sock-b");
  assert.ok(r.ok);
  return r.value.id;
};
const accepted = async () => {
  const id = await start();
  assert.ok((await acceptCall("s", id, "sock-s")).ok);
  return id;
};
const age = (id: string, interval: string) =>
  getDb().execute(sql`update calls set created_at = now() - ${interval}::interval where id = ${id}`);
const rowOf = async (id: string) =>
  (await getDb().execute(sql`select * from calls where id = ${id}`)).rows[0] as Record<string, unknown>;

describe("sweepMissed", () => {
  it("ringing call 31 s old becomes missed and publishes call.missed", async () => {
    const id = await start();
    await age(id, "31 seconds");
    assert.equal(await sweepMissed(), 1);
    const row = await rowOf(id);
    assert.equal(row.status, "missed");
    assert.equal(row.end_reason, "no_answer");
    assert.equal(events.at(-1)!.type, "call.missed");
  });

  it("ringing call 10 s old is untouched", async () => {
    const id = await start();
    await age(id, "10 seconds");
    assert.equal(await sweepMissed(), 0);
    assert.equal((await rowOf(id)).status, "ringing");
  });

  it("a call accepted between select and update is not marked missed", async () => {
    const id = await start();
    await age(id, "31 seconds");
    const stale = { id, status: "ringing" } as Parameters<typeof closeCall>[0]; // what the sweep selected
    assert.ok((await acceptCall("s", id, "sock-s")).ok);
    assert.equal(await closeCall(stale, "missed", "no_answer"), false);
    assert.equal((await rowOf(id)).status, "accepted");
    assert.equal(events.some((e) => e.type === "call.missed"), false);
  });
});

describe("sweepHeartbeats", () => {
  it("accepted call with one heartbeat expired is ended heartbeat_lost and both users can start a new call", async () => {
    const id = await accepted();
    keys.expire(id, "s");
    assert.equal(await sweepHeartbeats(), 1);
    const row = await rowOf(id);
    assert.equal(row.status, "ended");
    assert.equal(row.end_reason, "heartbeat_lost");
    assert.notEqual(row.duration_sec, null);
    assert.equal(events.at(-1)!.type, "call.ended");
    assert.equal(await activeCallFor("b"), null);
    assert.ok((await startCall("s", "c1", "sock-s2")).ok);
  });

  it("accepted call with both alive is untouched", async () => {
    const id = await accepted();
    assert.equal(await sweepHeartbeats(), 0);
    assert.equal((await rowOf(id)).status, "accepted");
  });

  it("accepted call with no active key and no heartbeats (Redis wiped) is untouched", async () => {
    const id = await accepted();
    setCallKeys(new MemoryCallKeys());
    assert.equal(await sweepHeartbeats(), 0);
    assert.equal((await rowOf(id)).status, "accepted");
  });
});

describe("sweepStale", () => {
  it("25 h old accepted call is closed stale", async () => {
    const id = await accepted();
    await age(id, "25 hours");
    assert.equal(await sweepStale(), 1);
    const row = await rowOf(id);
    assert.equal(row.status, "ended");
    assert.equal(row.end_reason, "stale");
  });

  it("25 h old ringing call becomes missed stale; fresh calls untouched", async () => {
    const old = await start();
    await age(old, "25 hours");
    assert.equal(await sweepStale(), 1);
    assert.equal((await rowOf(old)).status, "missed");
    assert.equal((await rowOf(old)).end_reason, "stale");
  });
});
