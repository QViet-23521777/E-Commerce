import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { giveTo, load, makeDriver, makeParcel, rows } from "./helpers/dispatch";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setSellerAddressLookup } from "../lookup/seller";
import { setUserProfileLookup } from "../lookup/users";
import { setGoodsLookup } from "../lookup/goods";
import { clearNameCache } from "../dispatch/views";
import { cancelDispatch } from "../dispatch/engine";
import { handOver } from "../dispatch/custody";
import { completeDelivery } from "../services/shippers";
import { assignHubStaff, setNow } from "../services/shipments";
import trackingRoutes from "../routes/tracking.routes";

const app = new Hono().route("/api/tracking", trackingRoutes);
const Q7 = "Quận 7, TP. Hồ Chí Minh";

const call = async (user: string, method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api/tracking${path}`, {
    method,
    headers: { "x-user-id": user, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json()) as any;
  return { status: res.status, data: json.data, message: json.message };
};
const open = (user: string, to: object, portal = "shipper") => call(user, "POST", `/${portal}/chats`, to);
const say = (user: string, id: string, text: unknown, portal = "shipper") => call(user, "POST", `/${portal}/chats/${id}/messages`, { text });
const list = async (user: string, portal = "shipper") => (await call(user, "GET", `/${portal}/chats`)).data.threads as any[];
const pushes = async () => (await rows("SELECT payload FROM outbox WHERE payload->>'kind' = 'chat' ORDER BY id")).map((r) => r.payload);
const buyer = (method: string, body?: unknown, path = "", user = "buyer1") => call(user, method, `/orders/o1/chat${path}`, body);

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(async () => {
  setSellerAddressLookup(null);
  setUserProfileLookup(null);
  setGoodsLookup(null);
  await teardownTestDb();
});
beforeEach(async () => {
  setGpsStore(new MemoryGpsStore());
  clearNameCache();
  setGoodsLookup(async () => ({}));
  setUserProfileLookup(async (id) => ({ name: `tên ${id}`, email: `${id}@test.local` }));
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches", "chat_threads");
  await assignHubStaff("staff", "HCM-Q7");
  await assignHubStaff("staff2", "HCM-Q7");
  await assignHubStaff("other", "BD");
  await makeDriver("a", "HCM-Q7");
  await makeDriver("b", "BD");
});
afterEach(() => setNow(null));

test("a driver writes to a hub; all its staff share the conversation, other hubs see nothing", async () => {
  const t = (await open("a", { hubCode: "HCM-Q7" })).data;
  assert.deepEqual([t.with, t.title, t.hubCode, t.canSend, t.messages], ["hub", "Kho Quận 7", "HCM-Q7", true, []]);
  assert.deepEqual(await list("staff", "hub"), [], "nothing was written yet");
  assert.equal((await say("a", t.id, "  Khách hẹn 5 giờ  ")).status, 201);
  for (const s of ["staff", "staff2"]) {
    const [row] = await list(s, "hub");
    assert.deepEqual([row.title, row.unread, row.ownDriver, row.last.text, row.last.mine], ["A", 1, true, "Khách hẹn 5 giờ", false]);
  }
  assert.deepEqual(await list("other", "hub"), []);
  assert.equal((await call("other", "GET", `/hub/chats/${t.id}`)).status, 404);
  const back = (await say("staff", t.id, "Ok", "hub")).data;
  assert.deepEqual(back.messages.map((m: any) => [m.mine, m.sender]), [[false, null], [true, "tên staff"]]);
  assert.equal((await list("a"))[0].unread, 1);
});

test("a driver may write to any hub, and keeps the old conversation after moving", async () => {
  const q7 = (await open("a", { hubCode: "HCM-Q7" })).data.id;
  await say("a", q7, "chào Q7");
  await rows("UPDATE shippers SET hub_id = (SELECT id FROM hubs WHERE code = 'BD') WHERE user_id = 'a'");
  assert.equal((await list("a")).length, 1);
  assert.equal((await say("a", q7, "Tôi chuyển kho rồi")).status, 201);
  assert.deepEqual(await list("other", "hub"), [], "the new hub cannot read it");
  assert.equal((await list("staff", "hub"))[0].ownDriver, false);
  assert.equal((await open("a", { hubCode: "XX" })).status, 404);
  const hubs = (await call("a", "GET", "/shipper/chats")).data.hubs;
  assert.ok(hubs.length > 10 && hubs.some((h: any) => h.code === "BD"));
});

test("two drivers share one conversation whoever starts, and nobody else reads it", async () => {
  const one = (await open("b", { driverCode: " a " })).data;
  const two = (await open("a", { driverCode: "B" })).data;
  assert.equal(one.id, two.id);
  assert.deepEqual([one.title, two.title], ["A", "B"]);
  await say("b", one.id, "đổi ca nhé");
  assert.deepEqual([(await list("a"))[0].unread, (await list("b"))[0].unread], [1, 0]);
  await say("a", one.id, "ok");
  assert.deepEqual([(await list("a"))[0].last.mine, (await list("b"))[0].last.mine], [true, false]);
  await makeDriver("c", "HCM-Q7");
  assert.equal((await call("c", "GET", `/shipper/chats/${one.id}`)).status, 404);
  assert.equal((await say("c", one.id, "x")).status, 404);
  assert.equal((await open("a", { driverCode: "A" })).status, 400);
  assert.equal((await open("a", { driverCode: "ZZ" })).status, 404);
});

test("a hub finds any driver by code, but has no way to reach a buyer or another hub", async () => {
  const t = (await open("staff", { driverCode: "B" }, "hub")).data;
  assert.deepEqual([t.title, t.ownDriver], ["B", false]);
  assert.equal((await open("b", { hubCode: "HCM-Q7" })).data.id, t.id);
  assert.equal((await open("staff", { orderId: "o1" }, "hub")).status, 400);
  assert.equal((await open("staff", { hubCode: "BD" }, "hub")).status, 400);
});

test("a driver and the buyer talk only while the driver has the parcel", async () => {
  await makeParcel("o1", { city: Q7, atHub: "HCM-Q7" });
  assert.equal((await open("a", { orderId: "o1" })).status, 403);
  assert.deepEqual((await buyer("GET")).data, { driverCode: null, canSend: false, unread: 0, messages: [] });
  assert.equal((await buyer("POST", { text: "alo" })).status, 409);
  const d = await giveTo("a", ["o1"], "staff", "HCM-Q7");
  const t = (await open("a", { orderId: "o1" })).data;
  assert.deepEqual([t.with, t.title], ["buyer", "o1"]);
  await say("a", t.id, "Tôi đang tới");
  const seen = (await buyer("GET")).data;
  assert.deepEqual([seen.driverCode, seen.canSend, seen.unread, seen.messages[0].sender], ["A", true, 1, "A"]);
  assert.doesNotMatch(JSON.stringify(seen), /tên|@test|"a"/, "no name, email or account id");
  assert.equal((await buyer("POST", { text: "Vâng" })).data.messages[1].mine, true);
  assert.doesNotMatch(JSON.stringify((await call("a", "GET", `/shipper/chats/${t.id}`)).data), /buyer1|Bí Mật/);
  assert.equal((await buyer("GET", undefined, "", "stranger")).status, 404);
  assert.equal((await buyer("POST", { text: "x" }, "", "stranger")).status, 404);
  assert.deepEqual(await list("staff", "hub"), [], "the hub does not read it");

  await handOver("staff", d);
  assert.equal((await say("a", t.id, "Tôi tới nơi rồi")).status, 201);
  await completeDelivery("o1", "a", "delivered");
  assert.equal((await say("a", t.id, "còn đó không")).status, 409);
  assert.equal((await buyer("POST", { text: "x" })).status, 409);
  assert.equal((await buyer("GET")).data.messages.length, 3, "still there to read");
  assert.equal((await call("a", "GET", `/shipper/chats/${t.id}`)).data.canSend, false);
});

test("a driver sees what is in the parcels they bring or wrote about, and nobody else's", async () => {
  let asked: string[][] = [];
  let down = true;
  setGoodsLookup(async (ids) => {
    asked.push([...ids].sort());
    if (down) throw new Error("down");
    return Object.fromEntries(ids.map((id) => [id, [{ name: `món ${id}`, image: null, quantity: 1 }]]));
  });
  for (const o of ["o1", "o2", "o3"]) await makeParcel(o, { city: Q7, atHub: "HCM-Q7" });
  await handOver("staff", await giveTo("a", ["o1"], "staff", "HCM-Q7"));
  await giveTo("a", ["o2"], "staff", "HCM-Q7");
  await say("a", (await open("a", { orderId: "o1" })).data.id, "alo");
  const goods = async (user = "a", portal = "shipper") => (await call(user, "GET", `/${portal}/chats`)).data.goods;
  assert.deepEqual(await goods(), {}, "messages still open when payment-service is down");
  down = false;
  assert.deepEqual(Object.keys(await goods()).sort(), ["o1", "o2"]);
  await completeDelivery("o1", "a", "delivered");
  asked = [];
  assert.equal((await goods()).o1[0].name, "món o1", "still named in the history");
  assert.deepEqual(asked, [], "asked about once");
  assert.deepEqual(await goods("b"), {});
  assert.equal(await goods("staff", "hub"), undefined);
});

test("the next driver of a parcel does not read what the first one and the buyer wrote", async () => {
  await makeParcel("o1", { city: Q7, atHub: "HCM-Q7" });
  const d = await giveTo("a", ["o1"], "staff", "HCM-Q7");
  await say("a", (await open("a", { orderId: "o1" })).data.id, "từ A");
  await cancelDispatch("staff", d);
  await makeDriver("c", "HCM-Q7");
  await giveTo("c", ["o1"], "staff", "HCM-Q7");
  const t = (await open("c", { orderId: "o1" })).data;
  assert.deepEqual(t.messages, []);
  await buyer("POST", { text: "gửi người mới" });
  assert.equal((await list("c"))[0].last.text, "gửi người mới");
  assert.equal((await list("a"))[0].last.text, "từ A");
  const all = (await buyer("GET")).data;
  assert.deepEqual([all.driverCode, all.messages.map((m: any) => m.text)], ["C", ["từ A", "gửi người mới"]]);
});

test("a load on the road gives no buyer to write to", async () => {
  await load("a", 1, "BD");
  const [{ order_id }] = await rows("SELECT order_id FROM shipments");
  assert.equal((await open("a", { orderId: order_id })).status, 403);
});

test("reading clears the count up to the message seen, for that end only", async () => {
  const id = (await open("a", { hubCode: "HCM-Q7" })).data.id;
  const first = (await say("a", id, "một")).data.messages[0].id;
  await say("a", id, "hai");
  const read = (upTo: unknown, user = "staff", portal = "hub") => call(user, "POST", `/${portal}/chats/${id}/read`, { upTo });
  assert.equal((await read(first)).status, 200);
  assert.equal((await list("staff2", "hub"))[0].unread, 1);
  const last = (await call("staff", "GET", `/hub/chats/${id}`)).data.messages[1].id;
  await read(last);
  await read(first);
  assert.equal((await list("staff", "hub"))[0].unread, 0, "an older mark does not come back");
  assert.equal((await read("nope")).status, 404);
  assert.equal((await read("00000000-0000-4000-8000-000000000000")).status, 404);
  assert.equal((await read(last, "other")).status, 404);
});

test("the buyer's count clears too", async () => {
  await makeParcel("o1", { city: Q7, atHub: "HCM-Q7" });
  await giveTo("a", ["o1"], "staff", "HCM-Q7");
  const m = (await say("a", (await open("a", { orderId: "o1" })).data.id, "alo")).data.messages[0].id;
  assert.equal((await buyer("POST", { upTo: m }, "/read")).status, 200);
  assert.equal((await buyer("GET")).data.unread, 0);
  assert.equal((await buyer("POST", { upTo: m }, "/read", "stranger")).status, 404);
});

test("text is 1 to 500 characters; twenty a minute, even sent at once", async () => {
  const id = (await open("a", { hubCode: "HCM-Q7" })).data.id;
  for (const bad of ["", "   ", "x".repeat(501), 5, null, "a\0b"]) assert.equal((await say("a", id, bad)).status, 400, String(bad));
  const sent = await Promise.all(Array.from({ length: 24 }, (_, i) => say("a", id, `tin ${i}`)));
  assert.deepEqual([sent.filter((s) => s.status === 201).length, sent.filter((s) => s.status === 429).length], [20, 4]);
  assert.equal((await say("staff", id, "ok", "hub")).status, 201, "others are not held back");
  const later = new Date(Date.now() + 61_000);
  setNow(() => later);
  assert.equal((await say("a", id, "x".repeat(500))).status, 201);
});

test("both ends are told that something changed, without the text", async () => {
  const id = (await open("a", { hubCode: "HCM-Q7" })).data.id;
  await say("a", id, "nội dung riêng");
  const [p] = await pushes();
  assert.deepEqual([...p.recipients].sort(), ["a", "staff", "staff2"]);
  assert.doesNotMatch(JSON.stringify(p), /nội dung/);
});

test("people without the job, and drivers who left, are refused", async () => {
  for (const portal of ["hub", "shipper"]) assert.equal((await call("nobody", "GET", `/${portal}/chats`)).status, 403);
  assert.equal((await call("a", "GET", "/hub/chats")).status, 403);
  const id = (await open("a", { hubCode: "HCM-Q7" })).data.id;
  await say("a", id, "chào");
  await rows("DELETE FROM shippers WHERE user_id = 'a'");
  assert.equal((await say("a", id, "x")).status, 403);
  assert.equal((await say("staff", id, "x", "hub")).status, 409);
  assert.equal((await call("staff", "GET", `/hub/chats/${id}`)).data.messages.length, 1);
});
