import "./helpers/db";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { MemoryCallKeys, setCallKeys, getCallKeys } from "../calls/store";
import { setConversationLookup } from "../calls/chat";
import { MediaEvent, setMediaEventPublisher } from "../calls/publisher";
import {
  acceptCall,
  activeCallFor,
  cancelCall,
  closeCall,
  endCall,
  heartbeat,
  rejectCall,
  startCall,
} from "../calls/service";

const events: MediaEvent[] = [];
const conv = { buyerId: "b", shopId: "s", buyerName: "Buyer", shopName: "Shop" };

before(setupTestDb);
after(async () => {
  setConversationLookup(null);
  setMediaEventPublisher(null);
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTables("calls");
  events.length = 0;
  setCallKeys(new MemoryCallKeys());
  setConversationLookup(async (id) => (id === "c1" ? conv : null));
  setMediaEventPublisher(async (e) => {
    events.push(e);
  });
});

const ok = <T>(r: { ok: boolean; value?: T; message?: string }) => {
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.value as T;
};
const fail = (r: { ok: boolean; status?: number }, status: number) => {
  assert.equal(r.ok, false);
  assert.equal(r.status, status);
};

describe("startCall", () => {
  it("startCall by buyer creates ringing call to shop and publishes call.ringing with callerSocket", async () => {
    const call = ok(await startCall("b", "c1", "sock-b"));
    assert.equal(call.status, "ringing");
    assert.equal(call.callerId, "b");
    assert.equal(call.calleeId, "s");
    assert.equal(call.callerName, "Buyer");
    assert.equal(call.calleeName, "Shop");
    assert.equal(events.length, 1);
    assert.equal(events[0].type, "call.ringing");
    assert.equal(events[0].callerSocket, "sock-b");
    assert.equal(events[0].callId, call.id);
    assert.ok(events[0].eventId);
    assert.ok(await getCallKeys().hasActive(call.id));
  });

  it("startCall by shop calls the buyer", async () => {
    const call = ok(await startCall("s", "c1", "sock-s"));
    assert.equal(call.calleeId, "b");
  });

  it("startCall by outsider → 403", async () => {
    fail(await startCall("x", "c1", "sock"), 403);
  });

  it("unknown conversation → 404", async () => {
    fail(await startCall("b", "nope", "sock"), 404);
  });

  it("lookup throws → 503", async () => {
    mock.method(console, "error", () => {});
    setConversationLookup(async () => {
      throw new Error("down");
    });
    try {
      fail(await startCall("b", "c1", "sock"), 503);
    } finally {
      mock.restoreAll();
    }
  });

  it("calling yourself → 400; bad socket id → 400", async () => {
    setConversationLookup(async () => ({ ...conv, shopId: "b" }));
    fail(await startCall("b", "c1", "sock"), 400);
    setConversationLookup(async () => conv);
    fail(await startCall("b", "c1", ""), 400);
    fail(await startCall("b", "c1", "x".repeat(65)), 400);
  });

  it("startCall when callee already in a call → 409 busy, existing call unchanged", async () => {
    setConversationLookup(async () => conv);
    const first = ok(await startCall("b", "c1", "sock-b"));
    const second = await startCall("s", "c1", "sock-s");
    fail(second, 409);
    assert.equal((second as { message: string }).message, "Người này đang bận");
    const rows = await getDb().execute(sql`select id, status from calls`);
    assert.equal(rows.rows.length, 1);
    assert.equal(rows.rows[0].id, first.id);
    assert.equal(rows.rows[0].status, "ringing");
    assert.equal(events.filter((e) => e.type === "call.ringing").length, 1);
  });
});

describe("transitions", () => {
  const ringing = async () => ok(await startCall("b", "c1", "sock-b"));

  it("acceptCall by callee → accepted, active keys set with both sockets, both heartbeats alive", async () => {
    const c = await ringing();
    const a = ok(await acceptCall("s", c.id, "sock-s"));
    assert.equal(a.status, "accepted");
    assert.ok(a.acceptedAt);
    const keys = getCallKeys();
    assert.ok(await keys.hasActive(c.id));
    assert.ok(await keys.alive(c.id, "b"));
    assert.ok(await keys.alive(c.id, "s"));
    const ev = events.at(-1)!;
    assert.equal(ev.type, "call.accepted");
    assert.equal(ev.callerSocket, "sock-b");
    assert.equal(ev.calleeSocket, "sock-s");
  });

  it("acceptCall by caller → 404; second accept → 409; accept after cancel → 409", async () => {
    const c = await ringing();
    fail(await acceptCall("b", c.id, "sock-b"), 404);
    ok(await acceptCall("s", c.id, "sock-s"));
    fail(await acceptCall("s", c.id, "sock-s"), 409);

    await resetTables("calls");
    const c2 = ok(await startCall("b", "c1", "sock-b2"));
    ok(await cancelCall("b", c2.id));
    fail(await acceptCall("s", c2.id, "sock-s"), 409);
  });

  it("unknown or malformed call id → 404", async () => {
    fail(await acceptCall("s", "00000000-0000-0000-0000-000000000000", "sock"), 404);
    fail(await acceptCall("s", "not-a-uuid", "sock"), 404);
  });

  it("rejectCall → rejected; clears the active key and publishes", async () => {
    const c = await ringing();
    fail(await rejectCall("b", c.id), 404);
    const r = ok(await rejectCall("s", c.id));
    assert.equal(r.status, "rejected");
    assert.equal(await getCallKeys().hasActive(c.id), false);
    assert.equal(events.at(-1)!.type, "call.rejected");
  });

  it("cancelCall → cancelled; clears the active key and publishes", async () => {
    const c = await ringing();
    fail(await cancelCall("s", c.id), 404);
    const r = ok(await cancelCall("b", c.id));
    assert.equal(r.status, "cancelled");
    assert.equal(await getCallKeys().hasActive(c.id), false);
    assert.equal(events.at(-1)!.type, "call.cancelled");
  });

  it("endCall sets duration_sec from accepted_at and status ended", async () => {
    const c = await ringing();
    ok(await acceptCall("s", c.id, "sock-s"));
    await getDb().execute(sql`update calls set accepted_at = now() - interval '65 seconds' where id = ${c.id}`);
    fail(await endCall("x", c.id), 404);
    const e = ok(await endCall("b", c.id));
    assert.equal(e.status, "ended");
    assert.ok(e.durationSec! >= 65 && e.durationSec! <= 67, String(e.durationSec));
    const row = (await getDb().execute(sql`select end_reason, ended_at from calls where id = ${c.id}`)).rows[0];
    assert.equal(row.end_reason, "hangup");
    assert.ok(row.ended_at);
    assert.equal(await getCallKeys().hasActive(c.id), false);
    const ev = events.at(-1)!;
    assert.equal(ev.type, "call.ended");
    assert.equal(ev.durationSec, e.durationSec);
  });

  it("endCall on a ringing call → 409", async () => {
    const c = await ringing();
    fail(await endCall("b", c.id), 409);
  });

  it("a failing publisher does not fail the operation", async () => {
    mock.method(console, "error", () => {});
    setMediaEventPublisher(async () => {
      throw new Error("kafka down");
    });
    try {
      const c = ok(await startCall("b", "c1", "sock-b"));
      ok(await cancelCall("b", c.id));
    } finally {
      mock.restoreAll();
    }
  });

  it("heartbeat on accepted call → ok, on ringing → 409, by outsider → 404", async () => {
    const c = await ringing();
    fail(await heartbeat("b", c.id), 409);
    ok(await acceptCall("s", c.id, "sock-s"));
    ok(await heartbeat("b", c.id));
    fail(await heartbeat("x", c.id), 404);
  });

  it("closeCall on an already-ended row returns false and publishes nothing", async () => {
    const c = await ringing();
    ok(await acceptCall("s", c.id, "sock-s"));
    ok(await endCall("b", c.id));
    const before = events.length;
    assert.equal(await closeCall({ id: c.id, status: "accepted" } as Parameters<typeof closeCall>[0], "ended", "stale"), false);
    assert.equal(events.length, before);
  });
});

describe("activeCallFor", () => {
  it("activeCallFor returns the ringing call for callee and null after it ends", async () => {
    const c = ok(await startCall("b", "c1", "sock-b"));
    assert.equal((await activeCallFor("s"))?.id, c.id);
    assert.equal((await activeCallFor("b"))?.id, c.id);
    assert.equal(await activeCallFor("x"), null);
    ok(await rejectCall("s", c.id));
    assert.equal(await activeCallFor("s"), null);
  });
});
