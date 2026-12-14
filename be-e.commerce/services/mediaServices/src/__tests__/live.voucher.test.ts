import "./helpers/db";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { liveSessions } from "../db/schema";
import { setRawEventPublisher } from "../events/producer";
import { PromotionClient, VoucherInput, httpPromotionClient, setPromotionClient, setPromotionFetch } from "../live/promotion";
import { sweepLive } from "../live/sweeper";
import { createSession, endByOwner, endSession, reportViewers, startSession } from "../live/service";
import { app } from "../app";

const events: any[] = [];
const created: VoucherInput[] = [];
const active: [string, boolean][] = [];
let failActive = false;
let failCreate = false;
const fake: PromotionClient = {
  async createVoucher(input) {
    if (failCreate) throw new Error("promotion down");
    created.push(input);
    return "LIVEABC123";
  },
  async setActive(id, a) {
    if (failActive) throw new Error("promotion down");
    active.push([id, a]);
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
  setPromotionClient(null);
  setPromotionFetch(null);
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTables("live_sessions");
  events.length = 0;
  created.length = 0;
  active.length = 0;
  failActive = false;
  failCreate = false;
  setRawEventPublisher(async (_k, e) => {
    events.push(e);
  });
  setPromotionClient(fake);
});

const rowOf = async (id: string) => (await getDb().select().from(liveSessions).where(eq(liveSessions.id, id)))[0];
const make = async () => {
  const r = await createSession("s1", { title: "Hello" });
  assert.ok(r.ok);
  return r.value.id;
};
const post = (id: string, body: unknown, user = "s1") =>
  app.request(`/api/media/live/${id}/voucher`, {
    method: "POST",
    headers: { "x-user-id": user, "x-user-role": "seller", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const body = { discountType: "fixed", discountValue: 5000 };

describe("POST /live/:id/voucher", () => {
  it("scheduled session: creates inactive, stores the code, publishes live.voucher", async () => {
    const id = await make();
    const res = await post(id, { ...body, minOrderAmount: 1000, code: "x" });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).data.voucherCode, "LIVEABC123");
    assert.equal(created[0].active, false);
    assert.equal(created[0].sessionId, id);
    assert.equal(created[0].sellerId, "s1");
    assert.equal(created[0].minOrderAmount, 1000);
    assert.equal((await rowOf(id)).voucherCode, "LIVEABC123");
    assert.deepEqual(events.at(-1), { type: "live.voucher", sessionId: id, code: "LIVEABC123" });
  });

  it("live session: created active", async () => {
    const id = await make();
    assert.ok((await startSession("s1", id)).ok);
    assert.equal((await post(id, body)).status, 200);
    assert.equal(created[0].active, true);
  });

  it("promotion error is 502 and nothing is stored or published", async () => {
    const id = await make();
    failCreate = true;
    const res = await post(id, body);
    assert.equal(res.status, 502);
    assert.equal((await res.json()).message, "Không tạo được voucher");
    assert.equal((await rowOf(id)).voucherCode, null);
    assert.equal(events.some((e) => e.type === "live.voucher"), false);
  });

  it("another seller is 403, an ended session is 409, a bad body is 400", async () => {
    const id = await make();
    assert.equal((await post(id, body, "s2")).status, 403);
    assert.equal((await post(id, { discountType: "x", discountValue: 5 })).status, 400);
    assert.equal((await post(id, { discountType: "fixed", discountValue: 0 })).status, 400);
    assert.ok((await startSession("s1", id)).ok);
    await endSession(id, "host");
    assert.equal((await post(id, body)).status, 409);
    assert.equal(created.length, 0);
  });

  it("a session that ends while the voucher is created gets it deactivated", async () => {
    const id = await make();
    assert.ok((await startSession("s1", id)).ok);
    const slow: PromotionClient = {
      ...fake,
      async createVoucher(input) {
        await endSession(id, "host");
        return fake.createVoucher(input);
      },
    };
    setPromotionClient(slow);
    assert.equal((await post(id, body)).status, 409);
    assert.deepEqual(active.at(-1), [id, false]);
    assert.equal((await rowOf(id)).voucherSynced, true);
  });

  it("a voucher created while the session goes live ends up active", async () => {
    const id = await make();
    const state = new Map<string, boolean>(); // what promotion holds
    setPromotionClient({
      async createVoucher(input) {
        // the seller presses Start while promotion is still creating the (inactive) voucher
        assert.ok((await startSession("s1", id)).ok);
        state.set(input.sessionId, input.active);
        return "LIVERACE01";
      },
      async setActive(sid, a) {
        if (state.has(sid)) state.set(sid, a);
      },
    });
    assert.equal((await post(id, body)).status, 200);
    assert.equal((await rowOf(id)).status, "live");
    assert.equal(state.get(id), true);
  });

  it("a duplicate code (promotion 409) is 409 Mã voucher đã tồn tại", async () => {
    const id = await make();
    setPromotionClient(httpPromotionClient);
    setPromotionFetch((async () =>
      new Response(JSON.stringify({ success: false, message: "duplicate key: promotion code already exists" }), {
        status: 409,
      })) as unknown as typeof fetch);
    try {
      const res = await post(id, { ...body, code: "SALE" });
      assert.equal(res.status, 409);
      assert.equal((await res.json()).message, "Mã voucher đã tồn tại");
      assert.equal((await rowOf(id)).voucherCode, null);
    } finally {
      setPromotionFetch(null);
    }
  });

  it("race path: the DB write itself fails -> 409 and the sweep deactivates the recently ended session", async () => {
    const id = await make();
    assert.ok((await startSession("s1", id)).ok);
    const db = getDb();
    setPromotionClient({
      ...fake,
      async createVoucher(input) {
        await endSession(id, "host");
        await db.execute(sql`create or replace function fail_vch() returns trigger as $$ begin raise exception 'boom'; end $$ language plpgsql`);
        await db.execute(sql`create trigger fail_vch_t before update on live_sessions for each row execute function fail_vch()`);
        return fake.createVoucher(input);
      },
    });
    try {
      assert.equal((await post(id, body)).status, 409);
    } finally {
      await db.execute(sql`drop trigger if exists fail_vch_t on live_sessions`);
    }
    assert.equal((await rowOf(id)).status, "ended");
    active.length = 0;
    await sweepLive();
    assert.deepEqual(active, [[id, false]]);
  });

  it("store write fails on a live session -> 502, voucher switched off", async () => {
    const id = await make();
    assert.ok((await startSession("s1", id)).ok);
    const db = getDb();
    setPromotionClient({
      ...fake,
      async createVoucher(input) {
        await db.execute(sql`create or replace function fail_vch() returns trigger as $$ begin raise exception 'boom'; end $$ language plpgsql`);
        await db.execute(sql`create trigger fail_vch_t before update on live_sessions for each row execute function fail_vch()`);
        return fake.createVoucher(input);
      },
    });
    try {
      assert.equal((await post(id, body)).status, 502);
    } finally {
      await db.execute(sql`drop trigger if exists fail_vch_t on live_sessions`);
    }
    assert.deepEqual(active.at(-1), [id, false]);
    assert.equal((await rowOf(id)).voucherCode, null);
  });

  it("race path: failed deactivation leaves voucher_synced false for the sweep", async () => {
    const id = await make();
    assert.ok((await startSession("s1", id)).ok);
    setPromotionClient({
      ...fake,
      async createVoucher(input) {
        await endSession(id, "host");
        failActive = true;
        return fake.createVoucher(input);
      },
    });
    assert.equal((await post(id, body)).status, 409);
    assert.equal((await rowOf(id)).voucherSynced, false);
    failActive = false;
    await sweepLive();
    assert.equal((await rowOf(id)).voucherSynced, true);
  });
});

describe("voucher lifecycle", () => {
  it("start activates the voucher; a session without one calls nothing", async () => {
    const id = await make();
    assert.ok((await startSession("s1", id)).ok);
    assert.deepEqual(active, []);
    const id2 = await make();
    await post(id2, body);
    assert.ok((await startSession("s1", id2)).ok);
    assert.deepEqual(active, [[id2, true]]);
  });

  it("a failed activation does not fail start", async () => {
    const id = await make();
    await post(id, body);
    failActive = true;
    assert.ok((await startSession("s1", id)).ok);
    assert.equal((await rowOf(id)).status, "live");
  });

  it("end deactivates and marks the session synced", async () => {
    const id = await make();
    await post(id, body);
    await startSession("s1", id);
    active.length = 0;
    assert.ok((await endByOwner("s1", id)).ok);
    assert.deepEqual(active, [[id, false]]);
    assert.equal((await rowOf(id)).voucherSynced, true);
  });

  it("a session with no voucher ends synced (promotion answers 200)", async () => {
    const id = await make();
    await startSession("s1", id);
    await endSession(id, "host");
    assert.equal((await rowOf(id)).voucherSynced, true);
  });

  it("the ended transition itself leaves voucher_synced false when deactivation cannot run", async () => {
    const id = await make();
    await startSession("s1", id);
    const { setVoucherDeactivator } = await import("../live/promotion");
    setVoucherDeactivator({ deactivate: async () => { throw new Error("process died"); } });
    try {
      await endSession(id, "host");
    } finally {
      setVoucherDeactivator(null);
    }
    const row = await rowOf(id);
    assert.equal(row.status, "ended");
    assert.equal(row.voucherSynced, false);
    await sweepLive();
    assert.equal((await rowOf(id)).voucherSynced, true);
  });

  it("a deactivation failure leaves voucher_synced false and the sweep fixes it", async () => {
    const id = await make();
    await post(id, body);
    await startSession("s1", id);
    active.length = 0;
    failActive = true;
    assert.ok((await endByOwner("s1", id)).ok);
    assert.equal((await rowOf(id)).status, "ended");
    assert.equal((await rowOf(id)).voucherSynced, false);
    await sweepLive();
    assert.equal((await rowOf(id)).voucherSynced, false);
    failActive = false;
    await sweepLive();
    assert.equal((await rowOf(id)).voucherSynced, true);
    assert.deepEqual(active, [[id, false]]);
  });
});

describe("http promotion client", () => {
  it("sends x-internal-secret and parses the code; non-2xx throws", async () => {
    process.env.INTERNAL_SECRET = "s3cret";
    process.env.PROMOTION_SERVICE_URL = "http://promo:3006/";
    const seen: { url: string; headers: Record<string, string>; body: any }[] = [];
    let status = 201;
    setPromotionFetch((async (url: string, init: any) => {
      seen.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ success: true, data: { code: "LIVEZZZ999" } }), { status });
    }) as unknown as typeof fetch);
    const code = await httpPromotionClient.createVoucher({
      sessionId: "a",
      sellerId: "s",
      active: false,
      discountType: "fixed",
      discountValue: 1,
    });
    assert.equal(code, "LIVEZZZ999");
    assert.equal(seen[0].url, "http://promo:3006/internal/live-vouchers");
    assert.equal(seen[0].headers["x-internal-secret"], "s3cret");
    await httpPromotionClient.setActive("a b", false);
    assert.equal(seen[1].url, "http://promo:3006/internal/live-vouchers/a%20b/active");
    status = 500;
    await assert.rejects(httpPromotionClient.setActive("a", true));
    delete process.env.PROMOTION_SERVICE_URL;
  });
});

describe("reportViewers", () => {
  it("a non-uuid id is 404", async () => {
    const r = await reportViewers("not-a-uuid", 3);
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.status, 404);
  });
});
