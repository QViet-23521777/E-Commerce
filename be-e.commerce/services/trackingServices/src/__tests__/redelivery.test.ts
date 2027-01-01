import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { giveTo, makeParcel, openOffer, rows } from "./helpers/dispatch";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { acceptOffer, cancelDispatch, createDispatch, tickDispatches } from "../dispatch/engine";
import { lateParcels } from "../dispatch/late";
import { hubStaffing } from "../dispatch/staffing";
import { currentOffer } from "../dispatch/views";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setUserProfileLookup } from "../lookup/users";
import { nextMorning, openSlots } from "../routing/slots";
import trackingRoutes, { internalRoutes } from "../routes/tracking.routes";
import { bookUnanswered } from "../services/redelivery";
import { applyScan, assignHubStaff, scan, setNow } from "../services/shipments";
import { completeDelivery } from "../services/shippers";

const app = new Hono().route("/api/tracking", trackingRoutes).route("/internal", internalRoutes);
const SECRET = "agent-secret-for-tests";
const NEAR = { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" };
const MIN = 60_000;
const HOUR = 60 * MIN;
/** A moment in Vietnam. */
const vn = (s: string) => new Date(`${s}+07:00`);
const at = (d: Date | string) => {
  const t = typeof d === "string" ? vn(d) : d;
  setNow(() => t);
};
const text = (s: { from: Date; to: Date }) => new Date(+s.from + 7 * HOUR).toISOString().slice(0, 16);
let hubId = "";

const call = async (user: string, method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api/tracking${path}`, {
    method,
    headers: { "content-type": "application/json", "x-user-id": user },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json()) as any;
  return { status: res.status, data: json.data, message: json.message };
};
const agent = async (method: string, path: string, body?: unknown) => {
  const res = await app.request(`/internal/agent${path}`, {
    method,
    headers: { "content-type": "application/json", "x-agent-secret": SECRET },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: ((await res.json()) as any).data };
};
const book = (from: unknown, user = "buyer1", id = "o1") => call(user, "PUT", `/orders/${id}/redelivery`, { from });
const view = async (user = "buyer1", id = "o1") => (await call(user, "GET", `/orders/${id}`)).data.redelivery;
const queued = async () => ((await agent("GET", "/queue")).data.parcels as any[]).map((p) => p.orderId);
const shipment = async (id = "o1") => (await rows(`SELECT * FROM shipments WHERE order_id = '${id}'`))[0];

/** Out with driver "a" and back again. */
const fail = async (id = "o1") => {
  await giveTo("a", [id], "staff", "HCM-Q7");
  await scan({ orderId: id, type: "out_for_delivery", actorId: "staff" });
  await completeDelivery(id, "a", "failed", "vắng nhà");
};
const failed = async (times = 1, when = "2027-03-10T09:00:00") => {
  at(when);
  await makeParcel("o1", NEAR);
  for (let i = 0; i < times; i++) await fail();
};

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  hubId = (await rows(`SELECT id FROM hubs WHERE code = 'HCM-Q7'`))[0].id;
});
after(async () => {
  setUserProfileLookup(null);
  delete process.env.AGENT_SECRET;
  await teardownTestDb();
});
beforeEach(async () => {
  process.env.AGENT_SECRET = SECRET;
  setGpsStore(new MemoryGpsStore());
  setUserProfileLookup(async (id) => ({ name: id, email: `${id}@test.local` }));
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches", "agent_notes");
  await assignHubStaff("staff", "HCM-Q7");
});
afterEach(() => setNow(null));

test("a slot is offered until two hours before it starts", () => {
  const first = (s: string) => text(openSlots(vn(s))[0]);
  assert.equal(first("2027-03-10T06:00:00"), "2027-03-10T08:00");
  assert.equal(first("2027-03-10T06:00:01"), "2027-03-10T13:00");
  assert.equal(first("2027-03-10T15:00:00"), "2027-03-10T17:00");
  assert.equal(first("2027-03-10T15:00:01"), "2027-03-11T08:00");
});

test("there are always three days, by the calendar in Vietnam", () => {
  const days = (s: string) => [...new Set(openSlots(vn(s)).map((o) => text(o).slice(0, 10)))];
  assert.deepEqual(days("2027-03-10T05:00:00"), ["2027-03-10", "2027-03-11", "2027-03-12"]);
  assert.deepEqual(days("2027-03-10T23:59:00"), ["2027-03-11", "2027-03-12", "2027-03-13"]);
  assert.deepEqual(days("2027-03-11T00:01:00"), ["2027-03-11", "2027-03-12", "2027-03-13"]);
  assert.deepEqual(days("2026-12-31T20:00:00"), ["2027-01-01", "2027-01-02", "2027-01-03"]);
  assert.equal(openSlots(vn("2027-03-10T05:00:00")).length, 9);
});

test("the nearest morning is today's only while it can still be chosen", () => {
  assert.equal(text(nextMorning(vn("2027-03-10T05:00:00"))), "2027-03-10T08:00");
  assert.equal(text(nextMorning(vn("2027-03-10T07:00:00"))), "2027-03-11T08:00");
});

test("no choice before a failure, one after it, and only for the buyer", async () => {
  at("2027-03-10T09:00:00");
  await makeParcel("o1", NEAR);
  assert.equal(await view(), null);
  await fail();
  const v = await view();
  assert.equal(v.state, "choose");
  assert.equal(v.slots[0].from, vn("2027-03-10T13:00:00").toISOString());
  assert.deepEqual((await view("seller1")).slots, []);
  assert.deepEqual((await view("staff")).slots, []);
  assert.equal((await book(v.slots[0].from, "seller1")).status, 404);
  assert.equal((await book(v.slots[0].from, "staff")).status, 404);
  assert.equal((await book(v.slots[0].from, "stranger")).status, 404);
  assert.equal((await book(v.slots[0].from, "buyer1", "nope")).status, 404);
});

test("the buyer books, changes their mind, and everyone concerned is told", async () => {
  await failed();
  await rows("DELETE FROM outbox");
  const { slots } = await view();
  const res = await book(slots[1].from);
  assert.equal(res.status, 200);
  assert.deepEqual({ ...res.data.redelivery, slots: 0 }, { state: "booked", from: slots[1].from, to: slots[1].to, by: "buyer", slots: 0 });
  assert.equal((await book(slots[3].from)).data.redelivery.from, slots[3].from);
  const told = (await rows("SELECT payload FROM outbox")).map((r) => r.payload);
  assert.equal(told.length, 2);
  for (const p of told) {
    assert.equal(p.kind, "redelivery");
    assert.deepEqual([...p.recipients].sort(), ["buyer1", "staff"]);
  }
  const { data } = await call("staff", "GET", "/hub/me");
  assert.deepEqual(data.shipments[0].redeliver, { from: slots[3].from, to: slots[3].to });
});

test("times that are over, too near, or made up are refused", async () => {
  await failed();
  const { slots } = await view();
  for (const bad of [vn("2027-03-10T08:00:00").toISOString(), vn("2027-03-10T14:00:00").toISOString(), vn("2027-03-20T08:00:00").toISOString(), "", null, 5, {}, "x'; --"]) {
    assert.equal((await book(bad)).status, 400, String(bad));
  }
  at("2027-03-10T11:00:01"); // the page was left open
  assert.equal((await book(slots[0].from)).status, 400);
  assert.equal((await shipment()).redeliver_from, null);
});

test("two choices at once leave one of them", async () => {
  await failed();
  const { slots } = await view();
  const both = await Promise.all([book(slots[0].from), book(slots[2].from)]);
  assert.deepEqual(both.map((b) => b.status), [200, 200]);
  const s = await shipment();
  const kept = slots.find((o: any) => o.from === new Date(s.redeliver_from).toISOString());
  assert.equal(new Date(s.redeliver_to).toISOString(), kept.to);
});

test("changing the time while a driver is being asked takes the parcel out of that offer", async () => {
  await failed();
  const { slots } = await view();
  const d = await createDispatch("staff", ["o1"], "a");
  const offer = (await openOffer(d.id))!;
  assert.equal((await book(slots[1].from)).status, 200);
  await assert.rejects(acceptOffer(offer.id, "a"), { status: 409 });
  await tickDispatches();
  assert.equal((await rows(`SELECT status FROM dispatches WHERE id = '${d.id}'`))[0].status, "cancelled");
  assert.equal((await shipment()).shipper_id, null);
  // Closing that search must not keep the parcel from going out at the new time.
  at(new Date(+new Date(slots[1].from) - HOUR));
  assert.deepEqual(await queued(), ["o1"]);
});

test("accepting and changing at the same moment: exactly one of them wins", async () => {
  await failed();
  const { slots } = await view();
  const d = await createDispatch("staff", ["o1"], "a");
  const offer = (await openOffer(d.id))!;
  const [took, booked] = await Promise.all([acceptOffer(offer.id, "a").then(() => true, () => false), book(slots[1].from)]);
  assert.notEqual(took, booked.status === 200);
});

test("once a shipper has it the time stays", async () => {
  await failed();
  const { slots } = await view();
  await book(slots[1].from);
  await giveTo("a", ["o1"], "staff", "HCM-Q7");
  const v = await view();
  assert.deepEqual([v.state, v.from, v.slots.length], ["accepted", slots[1].from, 0]);
  assert.equal((await book(slots[2].from)).status, 409);
  const mine = (await call("a", "GET", "/shipper/me")).data;
  assert.deepEqual(mine.parcels[0].redeliver, { from: slots[1].from, to: slots[1].to });
  await scan({ orderId: "o1", type: "out_for_delivery", actorId: "staff" });
  assert.equal(await view(), null);
  assert.equal((await book(slots[2].from)).status, 409);
  assert.deepEqual((await call("a", "GET", "/shipper/me")).data.jobs[0].redeliver, { from: slots[1].from, to: slots[1].to });
  await completeDelivery("o1", "a", "delivered");
  assert.equal((await shipment()).redeliver_from, null);
});

test("another failure clears the time; the third leaves it to the hub", async () => {
  await failed();
  await book((await view()).slots[1].from);
  await fail();
  assert.deepEqual([(await view()).state, (await view()).from], ["choose", null]);
  await fail();
  const v = await view();
  assert.deepEqual([v.state, v.slots.length], ["contact", 0]);
  assert.equal((await book(vn("2027-03-11T08:00:00").toISOString())).status, 409);
  at("2027-03-15T09:00:00");
  assert.equal(await bookUnanswered(), 0);
  assert.deepEqual(await queued(), []);
});

test("no answer in twelve hours sets the nearest morning, once, and the buyer can still change it", async () => {
  await failed();
  at("2027-03-10T20:59:00");
  assert.equal(await bookUnanswered(), 0);
  at("2027-03-10T21:00:00");
  assert.equal(await bookUnanswered(), 1);
  assert.equal(await bookUnanswered(), 0);
  const v = await view();
  assert.deepEqual([v.state, v.by, v.from], ["booked", "system", vn("2027-03-11T08:00:00").toISOString()]);
  assert.equal((await book(v.slots[4].from)).data.redelivery.by, "buyer");
});

test("nothing is set for a parcel the hub is sending out, or one just made", async () => {
  await failed();
  await makeParcel("o2", NEAR);
  const d = await createDispatch("staff", ["o1"], "a");
  at("2027-03-12T09:00:00");
  assert.equal(await bookUnanswered(), 0);
  await cancelDispatch("staff", d.id);
  assert.equal(await bookUnanswered(), 1);
  assert.equal((await shipment("o2")).redeliver_from, null);
});

test("the assistant gets the parcel one hour before the time, and not without one", async () => {
  await failed();
  const { slots } = await view();
  assert.deepEqual(await queued(), []);
  await book(slots[1].from);
  const start = +new Date(slots[1].from);
  at(new Date(start - 61 * MIN));
  assert.deepEqual(await queued(), []);
  assert.equal((await agent("POST", "/dispatches", { hubId, orderIds: ["o1"] })).status, 409);
  at(new Date(start - 60 * MIN));
  const q = (await agent("GET", "/queue")).data;
  assert.equal(q.parcels[0].orderId, "o1");
  assert.ok(!/redeliver|slot|buyer/i.test(JSON.stringify(q)));
  assert.equal((await agent("POST", "/dispatches", { hubId, orderIds: ["o1"] })).status, 201);
  assert.deepEqual((await currentOffer("a"))!.appointments, [{ from: slots[1].from, to: slots[1].to, count: 1 }]);
});

test("the hub taking it back counts only for the time it was taken back in", async () => {
  await failed();
  const early = await createDispatch("staff", ["o1"], "a");
  await cancelDispatch("staff", early.id);
  const { slots } = await view();
  await book(slots[1].from);
  const start = +new Date(slots[1].from);
  // The log keeps the database's clock; these are the moments the tests mean.
  await rows(`UPDATE dispatch_log SET created_at = '${vn("2027-03-10T09:05:00").toISOString()}'`);
  at(new Date(start - HOUR));
  assert.deepEqual(await queued(), ["o1"]);
  const near = await createDispatch("staff", ["o1"], "a");
  await cancelDispatch("staff", near.id);
  await rows(`UPDATE dispatch_log SET created_at = '${new Date(start - 30 * MIN).toISOString()}' WHERE dispatch_id = '${near.id}'`);
  assert.deepEqual(await queued(), []);
  await book((await view()).slots[2].from);
  at(new Date(+new Date((await view()).from) - HOUR));
  assert.deepEqual(await queued(), ["o1"]);
});

test("when the time is over and nobody took it, the buyer reads so and chooses again", async () => {
  await failed();
  const { slots } = await view();
  await book(slots[0].from);
  await rows("UPDATE shippers SET on_duty = false");
  at(new Date(+new Date(slots[0].from) - HOUR));
  await agent("POST", "/dispatches", { hubId, orderIds: ["o1"] });

  setNow(() => new Date(slots[0].to));
  const v = await view();
  assert.equal(v.state, "searching");
  assert.ok(v.slots.length > 0);
  assert.equal((await book(v.slots[0].from)).data.redelivery.state, "booked");
});

test("cancelling a load the parcel already left does not touch its new time", async () => {
  await failed();
  await makeParcel("o2", NEAR);
  const d = await createDispatch("staff", ["o1", "o2"], "a");
  const { slots } = await view();
  await book(slots[1].from);
  at(new Date(+new Date(slots[1].from) - 30 * MIN));
  await cancelDispatch("staff", d.id);
  // As the database would have it on that day.
  await rows(`UPDATE dispatch_log SET created_at = '${new Date(+new Date(slots[1].from) - 30 * MIN).toISOString()}'`);
  assert.deepEqual(await queued(), ["o1"]);
});

test("failing at the door also leaves the load, whatever happens to the rest of it", async () => {
  at("2027-03-10T09:00:00");
  await makeParcel("o1", NEAR);
  await makeParcel("o2", NEAR);
  const id = await giveTo("a", ["o1", "o2"], "staff", "HCM-Q7");
  await scan({ orderId: "o1", type: "out_for_delivery", actorId: "staff" });
  await completeDelivery("o1", "a", "failed");
  const { slots } = await view();
  await book(slots[1].from);
  const late = new Date(+new Date(slots[1].from) - 30 * MIN);
  at(late);
  await cancelDispatch("staff", id);
  await rows(`UPDATE dispatch_log SET created_at = '${late.toISOString()}'`);
  assert.deepEqual(await queued(), ["o1"]);
});

test("time over and the hub took it back: the buyer is not told someone is looking", async () => {
  await failed();
  const { slots } = await view();
  await book(slots[0].from);
  const d = await createDispatch("staff", ["o1"], "a");
  await rows("DELETE FROM outbox");
  await cancelDispatch("staff", d.id);
  assert.ok((await rows("SELECT payload FROM outbox")).some((r) => r.payload.kind === "redelivery" && r.payload.recipients.includes("buyer1")));
  at(new Date(slots[0].to));
  const v = await view();
  assert.deepEqual([v.state, v.from], ["choose", slots[0].from]);
});

test("the buyer's page hears when a shipper takes the parcel and when they give it back", async () => {
  await failed();
  const heard = async () => {
    const n = (await rows("SELECT payload FROM outbox")).filter((r) => r.payload.kind === "redelivery" && r.payload.recipients.includes("buyer1")).length;
    await rows("DELETE FROM outbox");
    return n;
  };
  await heard();
  const id = await giveTo("a", ["o1"], "staff", "HCM-Q7");
  assert.equal(await heard(), 1);
  await cancelDispatch("staff", id);
  assert.equal(await heard(), 1);
});

test("a parcel is not late while a new time is ahead, and the promise does not move", async () => {
  await failed();
  const promised = (await shipment()).promised_at;
  at("2027-03-13T09:00:00");
  assert.equal((await call("buyer1", "GET", "/orders/o1")).data.daysLate, 2);
  await book((await view()).slots[0].from);
  assert.equal((await call("buyer1", "GET", "/orders/o1")).data.daysLate, 0);
  assert.deepEqual(await lateParcels(getDb()), []);
  const over = new Date((await view()).to);
  setNow(() => over);
  assert.equal((await lateParcels(getDb())).length, 1);
  assert.equal((await call("staff", "GET", "/hub/me")).data.shipments[0].daysLate, 2);
  assert.deepEqual((await shipment()).promised_at, promised);
});

test("a parcel wanted more than a day from now needs no shipper yet", async () => {
  await failed();
  const need = async () => (await hubStaffing(getDb(), [hubId]))[0].toBuyer;
  assert.equal(await need(), 1);
  const { slots } = await view();
  await book(slots[slots.length - 1].from);
  assert.equal(await need(), 0);
  at(new Date(+new Date(slots[slots.length - 1].from) - 23 * HOUR));
  assert.equal(await need(), 1);
});

test("a simulated parcel is never booked", async () => {
  at("2027-03-10T09:00:00");
  await makeParcel("o1", NEAR);
  await rows("UPDATE shipments SET sim_speed = 60, attempts = 1");
  await applyScan({ orderId: "o1", type: "out_for_delivery", actor: { id: "system", role: "system", hubId: null } });
  await applyScan({ orderId: "o1", type: "failed_attempt", actor: { id: "system", role: "system", hubId: null } });
  at("2027-03-12T09:00:00");
  assert.equal(await bookUnanswered(), 0);
  assert.equal(await view(), null);
});
