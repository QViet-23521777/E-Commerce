import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import promotionRoutes from "../routes/promotion.routes";
import internalRoutes from "../routes/internal.routes";

process.env.INTERNAL_SECRET = "test-secret";
const app = new Hono().route("/api/promotions", promotionRoutes).route("/internal", internalRoutes);

const sellerH = { "x-internal-secret": "test-secret", "x-user-id": "seller-1", "x-user-role": "seller", "content-type": "application/json" };
const otherH = { ...sellerH, "x-user-id": "seller-2" };
const adminH = { ...sellerH, "x-user-id": "admin-1", "x-user-role": "admin" };
const secretH = { "x-internal-secret": "test-secret", "content-type": "application/json" };
const SID = "11111111-1111-4111-8111-111111111111";

const create = (over: Record<string, unknown> = {}) =>
  app.request("/internal/live-vouchers", {
    method: "POST",
    headers: secretH,
    body: JSON.stringify({ sessionId: SID, sellerId: "seller-1", active: false, discountType: "fixed", discountValue: 5000, ...over }),
  });
const setActive = (active: boolean, sid = SID) =>
  app.request(`/internal/live-vouchers/${sid}/active`, { method: "POST", headers: secretH, body: JSON.stringify({ active }) });
const validate = (code: string) =>
  app.request("/api/promotions/validate", {
    method: "POST",
    headers: { ...sellerH, "x-user-id": "buyer-1", "x-user-role": "user" },
    body: JSON.stringify({ code, items: [{ productId: "p1", quantity: 1, unitPrice: 100000 }] }),
  });
const rowsOf = async () => (await getDb().execute(sql`select * from promotions order by created_at`)).rows as any[];

before(setupTestDb);
beforeEach(() => resetTables("promotion_redemptions", "promotion_products", "promotions"));
after(teardownTestDb);

describe("live voucher", () => {
  it("internal routes without the secret answer 401", async () => {
    const a = await app.request("/internal/live-vouchers", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const b = await app.request(`/internal/live-vouchers/${SID}/active`, { method: "POST", headers: { "x-internal-secret": "nope" }, body: "{}" });
    assert.equal(a.status, 401);
    assert.equal(b.status, 401);
  });

  it("creates with a generated LIVE code, a 6 h window and the session id", async () => {
    const res = await create();
    assert.equal(res.status, 201);
    const { data } = await res.json();
    assert.match(data.code, /^LIVE[A-Z0-9]{6}$/);
    assert.equal(data.sellerId, "seller-1");
    assert.equal(data.active, false);
    const [row] = await rowsOf();
    assert.equal(row.live_session_id, SID);
    const hours = (new Date(row.end_date).getTime() - new Date(row.start_date).getTime()) / 3_600_000;
    assert.equal(hours, 6);
  });

  it("keeps an explicit code, upper-cased", async () => {
    const { data } = await (await create({ code: "mylive" })).json();
    assert.equal(data.code, "MYLIVE");
  });

  it("rejects an invalid discount with 400", async () => {
    assert.equal((await create({ discountType: "x" })).status, 400);
    assert.equal((await create({ discountValue: 0 })).status, 400);
    assert.equal((await create({ discountType: "percentage", discountValue: 150 })).status, 400);
    assert.equal((await create({ sessionId: "" })).status, 400);
  });

  it("is absent from /active and the admin-less public list, present for the owning seller and admin", async () => {
    const { data } = await (await create({ active: true })).json();
    const active = await (await app.request("/api/promotions/active", { headers: secretH })).json();
    assert.equal(active.data.some((p: any) => p.code === data.code), false);
    const mine = await (await app.request("/api/promotions", { headers: sellerH })).json();
    assert.equal(mine.items.some((p: any) => p.code === data.code), true);
    const other = await (await app.request("/api/promotions", { headers: otherH })).json();
    assert.equal(other.items.length, 0);
    const admin = await (await app.request("/api/promotions", { headers: adminH })).json();
    assert.equal(admin.items.some((p: any) => p.code === data.code), true);
    const { listPromotions } = await import("../services/promotion.service");
    assert.equal((await listPromotions({})).items.length, 0);
  });

  it("validates while active and fails after deactivation", async () => {
    const { data } = await (await create({ active: true })).json();
    assert.equal((await validate(data.code)).status, 200);
    assert.equal((await setActive(false)).status, 200);
    const res = await validate(data.code);
    assert.equal(res.status, 400);
    assert.match((await res.json()).message, /inactive/);
  });

  it("replacing a voucher keeps the old row and its redemptions, but the old code no longer validates", async () => {
    const first = (await (await create({ code: "FIRST1", active: true })).json()).data;
    const redeem = await app.request("/api/promotions/redeem", {
      method: "POST",
      headers: { ...sellerH, "x-user-id": "buyer-1", "x-user-role": "user" },
      body: JSON.stringify({ code: first.code, items: [{ productId: "p1", quantity: 1, unitPrice: 100000 }] }),
    });
    assert.equal(redeem.status, 200);
    const second = (await (await create({ code: "SECOND", active: true })).json()).data;
    const rows = await rowsOf();
    assert.deepEqual(rows.map((r) => [r.code, r.active]), [["FIRST1", false], ["SECOND", true]]);
    const redemptions = (await getDb().execute(sql`select * from promotion_redemptions`)).rows as any[];
    assert.deepEqual(redemptions.map((r) => [r.promotion_id, r.user_id, r.count]), [[first.id, "buyer-1", 1]]);
    assert.equal((await validate(first.code)).status, 400);
    assert.equal((await validate(second.code)).status, 200);
    // turning the session voucher off and on again only ever revives the current one
    assert.equal((await setActive(false)).status, 200);
    assert.equal((await setActive(true)).status, 200);
    assert.equal((await validate(first.code)).status, 400);
    assert.equal((await validate(second.code)).status, 200);
  });

  it("replacing with a code that already exists is 409 and changes nothing", async () => {
    await create({ code: "SAME1", discountValue: 5000, active: true });
    const again = await create({ code: "same1", discountValue: 7000 });
    assert.equal(again.status, 409);
    const rows = await rowsOf();
    assert.deepEqual(rows.map((r) => [r.code, r.discount_value, r.active]), [["SAME1", 5000, true]]);
  });

  it("two concurrent creates for one session leave exactly one active voucher", async () => {
    for (let i = 0; i < 5; i++) {
      await resetTables("promotion_redemptions", "promotion_products", "promotions");
      const res = await Promise.all([create({ active: true }), create({ active: true }), create({ active: true })]);
      assert.deepEqual(res.map((r) => r.status), [201, 201, 201]);
      const rows = await rowsOf();
      assert.equal(rows.length, 3);
      assert.equal(rows.filter((r) => r.active).length, 1, `round ${i}`);
    }
  });

  it("a live voucher cannot be deleted (its redemptions would go with it)", async () => {
    const { data } = await (await create()).json();
    const res = await app.request(`/api/promotions/${data.id}`, { method: "DELETE", headers: sellerH });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).message, "Voucher live do phiên live quản lý");
    const admin = await app.request(`/api/promotions/${data.id}`, { method: "DELETE", headers: adminH });
    assert.equal(admin.status, 400);
    assert.equal((await rowsOf()).length, 1);
  });

  it("a code held by another promotion is still a duplicate (409)", async () => {
    await create({ code: "TAKEN1", sessionId: "33333333-3333-4333-8333-333333333333" });
    const res = await create({ code: "TAKEN1" });
    assert.equal(res.status, 409);
  });

  it("a voucher created inactive on a scheduled session validates once the session goes live", async () => {
    const { data } = await (await create({ active: false })).json();
    assert.equal((await validate(data.code)).status, 400);
    const res = await setActive(true);
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).data, { updated: 1 });
    assert.equal((await validate(data.code)).status, 200);
  });

  it("activation resets the window to now .. now + 6 h", async () => {
    await create();
    await getDb().execute(sql`update promotions set start_date = now() - interval '10 hours', end_date = now() - interval '4 hours'`);
    assert.equal((await setActive(true)).status, 200);
    const [row] = await rowsOf();
    assert.equal(row.active, true);
    const startAgeSec = (Date.now() - new Date(row.start_date).getTime()) / 1000;
    assert.ok(Math.abs(startAgeSec) < 30, `start is ${startAgeSec}s from now`);
    assert.equal((new Date(row.end_date).getTime() - new Date(row.start_date).getTime()) / 3_600_000, 6);
  });

  it("set active is 200 when the session has no voucher", async () => {
    const res = await setActive(false, "22222222-2222-4222-8222-222222222222");
    assert.equal(res.status, 200);
    assert.equal(res.ok, true);
  });

  it("PATCH of active, startDate or endDate on a live voucher is 400; other fields are fine", async () => {
    const { data } = await (await create()).json();
    for (const patch of [{ active: true }, { startDate: "2030-01-01" }, { endDate: "2031-01-01" }]) {
      const res = await app.request(`/api/promotions/${data.id}`, { method: "PATCH", headers: sellerH, body: JSON.stringify(patch) });
      assert.equal(res.status, 400);
      assert.match((await res.json()).message, /Voucher live do phiên live quản lý/);
    }
    const ok = await app.request(`/api/promotions/${data.id}`, { method: "PATCH", headers: sellerH, body: JSON.stringify({ title: "New" }) });
    assert.equal(ok.status, 200);
    assert.equal((await rowsOf())[0].active, false);
  });
});
