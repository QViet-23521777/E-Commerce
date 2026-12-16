import "./helpers/db";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { setRawEventPublisher } from "../events/producer";
import { getHostKeys, setHostKeys, MemoryHostKeys } from "../live/hostKeys";
import { MemoryViewerCount, setViewerCount } from "../live/store";
import { getDb } from "../db/client";
import { liveSessions } from "../db/schema";
import { createSession, endByOwner, endSession, getSession, issueViewerToken, listLive, startSession } from "../live/service";

const events: { key: string; event: any }[] = [];
const viewers = new MemoryViewerCount();

before(async () => {
  process.env.LIVEKIT_URL = "ws://localhost:7880";
  process.env.LIVEKIT_API_KEY = "devkey";
  process.env.LIVEKIT_API_SECRET = "secret-secret-secret-secret-secret";
  await setupTestDb();
});
after(async () => {
  setRawEventPublisher(null);
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTables("live_sessions");
  events.length = 0;
  setRawEventPublisher(async (key, event) => {
    events.push({ key, event });
  });
  setViewerCount(viewers);
});

const make = async (seller = "s1") => {
  const r = await createSession(seller, { title: "Hello" });
  assert.ok(r.ok);
  return r.value;
};

describe("live service", () => {
  it("createSession stores trimmed title, capped sellerName and room name", async () => {
    const r = await createSession("s1", { title: "  Sale  ", sellerName: "x".repeat(100) });
    assert.ok(r.ok);
    assert.equal(r.value.title, "Sale");
    assert.equal(r.value.sellerName.length, 80);
    assert.equal(r.value.status, "scheduled");
    const fb = await createSession("s1", { title: "t", sellerName: "  " });
    assert.ok(fb.ok);
    assert.equal(fb.value.sellerName, "Shop");
  });

  it("rejects empty and overlong titles", async () => {
    for (const title of ["", "   ", "x".repeat(121), 5, undefined]) {
      const r = await createSession("s1", { title });
      assert.equal(r.ok, false);
    }
    assert.ok((await createSession("s1", { title: "x".repeat(120) })).ok);
  });

  it("start twice returns a token both times and one live.started", async () => {
    const s = await make();
    const a = await startSession("s1", s.id);
    const b = await startSession("s1", s.id);
    assert.ok(a.ok && b.ok);
    assert.equal(a.value.session.status, "live");
    assert.ok(a.value.token && b.value.token);
    assert.equal(a.value.url, "ws://localhost:7880");
    assert.deepEqual(events.map((e) => e.event.type), ["live.started"]);
    assert.equal(events[0].key, s.id);
  });

  it("scheduled -> live seeds host-gone so a host that never joins is swept", async () => {
    setHostKeys(new MemoryHostKeys());
    const s = await make();
    const before = Date.now();
    const a = await startSession("s1", s.id);
    assert.ok(a.ok);
    const at = await getHostKeys().goneAt(s.id);
    assert.ok(at !== null && at >= before);
    // a repeat start must not move the timestamp
    await getHostKeys().markGone(s.id, 1);
    await startSession("s1", s.id);
    assert.equal(await getHostKeys().goneAt(s.id), 1);
  });

  it("a host-key store error neither fails the start nor skips live.started", async () => {
    const broken = new MemoryHostKeys();
    broken.markGone = async () => {
      throw new Error("redis down");
    };
    setHostKeys(broken);
    const s = await make();
    const logged: string[] = [];
    const orig = console.error;
    console.error = (...args: unknown[]) => void logged.push(args.join(" "));
    let a;
    try {
      a = await startSession("s1", s.id);
    } finally {
      console.error = orig;
      setHostKeys(new MemoryHostKeys());
    }
    assert.ok(a.ok && a.value.session.status === "live" && a.value.token);
    assert.deepEqual(events.map((e) => e.event.type), ["live.started"]);
    assert.ok(logged.some((l) => l.includes("redis down")));
  });

  it("start by another seller is 403; after end is 409", async () => {
    const s = await make();
    const other = await startSession("s2", s.id);
    assert.ok(!other.ok && other.status === 403);
    assert.ok((await startSession("s1", s.id)).ok);
    assert.ok((await endByOwner("s1", s.id)).ok);
    const late = await startSession("s1", s.id);
    assert.ok(!late.ok && late.status === 409);
  });

  it("endSession publishes live.ended exactly once", async () => {
    const s = await make();
    await startSession("s1", s.id);
    events.length = 0;
    await Promise.all([endSession(s.id, "host"), endSession(s.id, "stale"), endSession(s.id, "host_left")]);
    assert.equal(events.filter((e) => e.event.type === "live.ended").length, 1);
    const v = await getSession(s.id);
    assert.ok(v.ok && v.value.status === "ended" && v.value.endedAt);
  });

  it("ending a scheduled session publishes no live.ended", async () => {
    const s = await make();
    const r = await endByOwner("s1", s.id);
    assert.ok(r.ok && r.value.status === "ended");
    assert.equal(events.filter((e) => e.event.type === "live.ended").length, 0);
  });

  it("viewer token only while live", async () => {
    const s = await make();
    let r = await issueViewerToken(s.id);
    assert.ok(!r.ok && r.status === 409);
    await startSession("s1", s.id);
    r = await issueViewerToken(s.id);
    assert.ok(r.ok && r.value.token);
    await endSession(s.id, "host");
    r = await issueViewerToken(s.id);
    assert.ok(!r.ok && r.status === 409);
  });

  it("503 when LiveKit is not configured", async () => {
    const s = await make();
    const saved = process.env.LIVEKIT_API_KEY;
    delete process.env.LIVEKIT_API_KEY;
    try {
      const a = await startSession("s1", s.id);
      const b = await issueViewerToken(s.id);
      assert.ok(!a.ok && a.status === 503 && a.message === "Livestream chưa được cấu hình");
      assert.ok(!b.ok && b.status === 503);
    } finally {
      process.env.LIVEKIT_API_KEY = saved;
    }
  });

  it("listLive returns only live sessions, newest first, with viewers", async () => {
    const a = await make();
    const b = await make();
    await make();
    await startSession("s1", a.id);
    await new Promise((r) => setTimeout(r, 5));
    await startSession("s1", b.id);
    viewers.set(b.id, 7);
    const list = await listLive();
    assert.deepEqual(list.map((x) => x.id), [b.id, a.id]);
    assert.equal(list[0].viewers, 7);
  });

  it("listLive returns at most 50 sessions, newest first", async () => {
    const t0 = Date.now();
    const rows = await getDb()
      .insert(liveSessions)
      .values(
        Array.from({ length: 51 }, (_, i) => ({
          sellerId: "s1",
          sellerName: "Shop",
          title: `t${i}`,
          status: "live",
          startedAt: new Date(t0 - i * 1000),
        })),
      )
      .returning();
    const list = await listLive();
    assert.equal(list.length, 50);
    assert.deepEqual(list.map((x) => x.id), rows.slice(0, 50).map((r) => r.id));
  });
});
