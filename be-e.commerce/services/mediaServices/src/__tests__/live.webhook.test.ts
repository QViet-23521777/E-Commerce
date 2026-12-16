import { createHash } from "node:crypto";
import { AccessToken } from "livekit-server-sdk";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { liveSessions } from "../db/schema";
import { setRawEventPublisher } from "../events/producer";
import { MemoryHostKeys, setHostKeys } from "../live/hostKeys";
import { setVoucherDeactivator, sweepLive } from "../live/sweeper";
import { createSession, startSession } from "../live/service";
import { app } from "../app";

const SECRET = "secret-secret-secret-secret-secret";
const events: any[] = [];
let hostKeys: MemoryHostKeys;

before(async () => {
  process.env.LIVEKIT_URL = "ws://localhost:7880";
  process.env.LIVEKIT_API_KEY = "devkey";
  process.env.LIVEKIT_API_SECRET = SECRET;
  await setupTestDb();
});
after(async () => {
  setRawEventPublisher(null);
  setVoucherDeactivator(null);
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTables("live_sessions");
  events.length = 0;
  setRawEventPublisher(async (_k, e) => {
    events.push(e);
  });
  hostKeys = new MemoryHostKeys();
  setHostKeys(hostKeys);
  setVoucherDeactivator(null);
});

const sign = (body: string, secret = SECRET) => {
  const at = new AccessToken("devkey", secret);
  (at as any).sha256 = createHash("sha256").update(body).digest("base64");
  return at.toJwt();
};

const hook = async (event: object, auth?: string | null) => {
  const body = JSON.stringify({ id: "e1", createdAt: 1, ...event });
  const headers: Record<string, string> = { "content-type": "application/webhook+json" };
  const a = auth === undefined ? await sign(body) : auth;
  if (a) headers.authorization = a;
  return app.request("/api/media/livekit/webhook", { method: "POST", headers, body });
};

const liveSession = async (sellerId = "s1") => {
  const c = await createSession(sellerId, { title: "Live" });
  assert.ok(c.ok);
  const s = await startSession(sellerId, c.value.id);
  assert.ok(s.ok);
  await hostKeys.clear(c.value.id); // the host has joined the room (startSession seeds host-gone until then)
  events.length = 0;
  return c.value.id;
};
const rowOf = async (id: string) => (await getDb().select().from(liveSessions).where(eq(liveSessions.id, id)))[0];
const left = (id: string, identity = "s1", sid?: string) =>
  hook({ event: "participant_left", room: { name: `live-${id}` }, participant: { identity, ...(sid ? { sid } : {}) } });
const joined = (id: string, identity = "s1", sid?: string) =>
  hook({ event: "participant_joined", room: { name: `live-${id}` }, participant: { identity, ...(sid ? { sid } : {}) } });

describe("livekit webhook", () => {
  it("rejects a bad or missing signature with 401 and changes nothing", async () => {
    const id = await liveSession();
    const body = JSON.stringify({ id: "e1", createdAt: 1, event: "room_finished", room: { name: `live-${id}` } });
    for (const auth of [await sign(body, "wrong-secret-wrong-secret-wrong-00"), null]) {
      const res = await app.request("/api/media/livekit/webhook", {
        method: "POST",
        headers: auth ? { authorization: auth } : {},
        body,
      });
      assert.equal(res.status, 401);
    }
    assert.equal((await rowOf(id)).status, "live");
    assert.equal(events.length, 0);
  });

  it("room_finished ends the session; twice publishes one live.ended", async () => {
    const id = await liveSession();
    const ev = { event: "room_finished", room: { name: `live-${id}` } };
    assert.equal((await hook(ev)).status, 200);
    assert.equal((await hook(ev)).status, 200);
    const row = await rowOf(id);
    assert.equal(row.status, "ended");
    assert.equal(row.endReason, "room_finished");
    assert.deepEqual(events.filter((e) => e.type === "live.ended"), [{ type: "live.ended", sessionId: id, reason: "room_finished" }]);
  });

  it("an unknown room, a non-live room name or a non-uuid id is 200 and no change", async () => {
    const id = await liveSession();
    for (const name of ["live-00000000-0000-7000-8000-000000000000", "other-room", "live-not-a-uuid"]) {
      assert.equal((await hook({ event: "room_finished", room: { name } })).status, 200);
    }
    assert.equal((await rowOf(id)).status, "live");
  });

  it("host gone 61 s ends host_left; 59 s does not", async () => {
    const id = await liveSession();
    await left(id);
    await sweepLive(new Date(Date.now() + 59_000));
    assert.equal((await rowOf(id)).status, "live");
    assert.equal(await sweepLive(new Date(Date.now() + 61_000)), 1);
    const row = await rowOf(id);
    assert.equal(row.status, "ended");
    assert.equal(row.endReason, "host_left");
    assert.equal(events.filter((e) => e.type === "live.ended").length, 1);
  });

  it("a viewer leaving is not the host leaving", async () => {
    const id = await liveSession();
    await left(id, "viewer-abc");
    await sweepLive(new Date(Date.now() + 120_000));
    assert.equal((await rowOf(id)).status, "live");
  });

  it("host left then rejoined stays live", async () => {
    const id = await liveSession();
    await left(id);
    await joined(id);
    await sweepLive(new Date(Date.now() + 120_000));
    assert.equal((await rowOf(id)).status, "live");
  });

  it("a late participant_left of the host's old connection does not mark the new one gone", async () => {
    const id = await liveSession();
    await joined(id, "s1", "PA_new");
    await left(id, "s1", "PA_old"); // the reconnect's old connection, delivered after the new join
    assert.equal(await hostKeys.goneAt(id), null);
    await sweepLive(new Date(Date.now() + 120_000));
    assert.equal((await rowOf(id)).status, "live");
    await left(id, "s1", "PA_new");
    assert.notEqual(await hostKeys.goneAt(id), null);
  });

  it("participant_left with no recorded sid (lost joined webhook) marks the host gone", async () => {
    const id = await liveSession();
    await left(id, "s1", "PA_x");
    assert.equal(await sweepLive(new Date(Date.now() + 61_000)), 1);
    assert.equal((await rowOf(id)).endReason, "host_left");
  });

  it("a host participant_joined without a sid clears the recorded sid", async () => {
    const id = await liveSession();
    await joined(id, "s1", "PA_1");
    await joined(id, "s1");
    assert.equal(await hostKeys.getHostSid(id), null);
    await left(id, "s1", "PA_other");
    assert.notEqual(await hostKeys.goneAt(id), null);
  });

  it("the sweep forgets the host sid only for sessions it ended", async () => {
    const a = await liveSession();
    const b = await liveSession();
    await joined(a, "s1", "PA_a");
    await joined(b, "s1", "PA_b");
    await left(a, "s1", "PA_a");
    await sweepLive(new Date(Date.now() + 61_000));
    assert.equal((await rowOf(a)).status, "ended");
    assert.equal(await hostKeys.getHostSid(a), null);
    assert.equal(await hostKeys.getHostSid(b), "PA_b");
  });

  it("a session live for 6 h 1 min is ended stale; 5 h 59 min is not", async () => {
    const id = await liveSession();
    const startedAt = (await rowOf(id)).startedAt!.getTime();
    await sweepLive(new Date(startedAt + (6 * 60 - 1) * 60_000));
    assert.equal((await rowOf(id)).status, "live");
    await sweepLive(new Date(startedAt + (6 * 60 + 1) * 60_000));
    const row = await rowOf(id);
    assert.equal(row.status, "ended");
    assert.equal(row.endReason, "stale");
  });

  it("retries voucher deactivation for ended sessions until it succeeds", async () => {
    const id = await liveSession();
    await getDb().update(liveSessions).set({ status: "ended", voucherSynced: false }).where(eq(liveSessions.id, id));
    const calls: string[] = [];
    let fail = true;
    setVoucherDeactivator({
      deactivate: async (sid) => {
        calls.push(sid);
        if (fail) throw new Error("promotion down");
      },
    });
    await sweepLive(new Date());
    assert.equal((await rowOf(id)).voucherSynced, false);
    fail = false;
    await sweepLive(new Date());
    assert.equal((await rowOf(id)).voucherSynced, true);
    await sweepLive(new Date());
    assert.deepEqual(calls, [id, id]);
  });
});
