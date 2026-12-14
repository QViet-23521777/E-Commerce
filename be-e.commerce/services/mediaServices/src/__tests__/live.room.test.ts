import "./helpers/db";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { setRawEventPublisher } from "../events/producer";
import { MemoryHostKeys, setHostKeys } from "../live/hostKeys";
import { setRoomClient, type RoomClient } from "../live/livekit";
import { createSession, endByOwner, endSession, getSession, startSession } from "../live/service";
import { sweepLive } from "../live/sweeper";

const events: any[] = [];
let deleted: { room: string; eventsBefore: string[] }[] = [];

const recording: RoomClient = {
  async deleteRoom(room) {
    deleted.push({ room, eventsBefore: events.map((e) => e.type) });
  },
};

before(async () => {
  process.env.LIVEKIT_URL = "ws://localhost:7880";
  process.env.LIVEKIT_API_KEY = "devkey";
  process.env.LIVEKIT_API_SECRET = "secret-secret-secret-secret-secret";
  await setupTestDb();
});
after(async () => {
  setRawEventPublisher(null);
  setRoomClient(null);
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTables("live_sessions");
  events.length = 0;
  deleted = [];
  setRawEventPublisher(async (_k, e) => {
    events.push(e);
  });
  setHostKeys(new MemoryHostKeys());
  setRoomClient(recording);
});

/** Runs fn with console.error captured; returns the logged lines. */
const quiet = async (fn: () => Promise<void>): Promise<string[]> => {
  const logged: string[] = [];
  const orig = console.error;
  console.error = (...args: unknown[]) => void logged.push(args.join(" "));
  try {
    await fn();
  } finally {
    console.error = orig;
  }
  return logged;
};

const live = async () => {
  const c = await createSession("s1", { title: "Live" });
  assert.ok(c.ok);
  assert.ok((await startSession("s1", c.value.id)).ok);
  return c.value.id;
};

describe("LiveKit room closed on end", () => {
  it("seller end deletes the room once, after live.ended", async () => {
    const id = await live();
    assert.ok((await endByOwner("s1", id)).ok);
    assert.ok((await endByOwner("s1", id)).ok); // already ended: no second delete
    assert.deepEqual(deleted, [{ room: `live-${id}`, eventsBefore: ["live.started", "live.ended"] }]);
  });

  it("host_left and stale ends delete the room once", async () => {
    const a = await live();
    await endSession(a, "host_left");
    const b = await live();
    const startedAt = Date.now();
    await sweepLive(new Date(startedAt + (6 * 60 + 1) * 60_000));
    assert.deepEqual(deleted.map((d) => d.room), [`live-${a}`, `live-${b}`]);
    assert.ok(deleted.every((d) => d.eventsBefore.at(-1) === "live.ended"));
  });

  it("room_finished does not delete the room (it is already gone)", async () => {
    const id = await live();
    await endSession(id, "room_finished");
    assert.deepEqual(deleted, []);
  });

  it("a scheduled session closed quietly never touches LiveKit", async () => {
    const c = await createSession("s1", { title: "Never" });
    assert.ok(c.ok);
    assert.ok((await endByOwner("s1", c.value.id)).ok);
    assert.deepEqual(deleted, []);
  });

  it("skipped when LiveKit is unconfigured", async () => {
    const id = await live();
    const saved = process.env.LIVEKIT_API_KEY;
    delete process.env.LIVEKIT_API_KEY;
    try {
      await endSession(id, "host");
    } finally {
      process.env.LIVEKIT_API_KEY = saved;
    }
    assert.deepEqual(deleted, []);
    const v = await getSession(id);
    assert.ok(v.ok && v.value.status === "ended");
  });

  it("a throwing room client does not fail the end", async () => {
    const id = await live();
    setRoomClient({
      async deleteRoom() {
        throw new Error("twirp 500");
      },
    });
    const logged = await quiet(async () => {
      const r = await endByOwner("s1", id);
      assert.ok(r.ok && r.value.status === "ended");
    });
    assert.equal(events.filter((e) => e.type === "live.ended").length, 1);
    assert.ok(logged.some((l) => l.includes("twirp 500")));
  });

  it("a hanging room client is abandoned after the timeout", async () => {
    const id = await live();
    setRoomClient({ deleteRoom: () => new Promise<void>(() => {}) }, 50);
    const t0 = Date.now();
    const logged = await quiet(async () => {
      const r = await endByOwner("s1", id);
      assert.ok(r.ok && r.value.status === "ended");
    });
    assert.ok(Date.now() - t0 < 2000);
    assert.ok(logged.some((l) => l.includes("timed out")));
  });
});
