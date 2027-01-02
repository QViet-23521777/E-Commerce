import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { load, makeDriver, makeParcel, openOffer, rows } from "./helpers/dispatch";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setUserProfileLookup } from "../lookup/users";
import { assignHubStaff, setNow } from "../services/shipments";
import { completeDelivery, listShipperJobs } from "../services/shippers";
import { handOver } from "../dispatch/custody";
import { setDuty } from "../dispatch/drivers";
import { acceptOffer, createDispatch, declineOffer, retryDispatch, tickDispatches, type Why } from "../dispatch/engine";
import { hubNotes } from "../dispatch/agent";
import { clearNameCache, currentOffer } from "../dispatch/views";
import { internalRoutes } from "../routes/tracking.routes";
import dispatchRoutes from "../routes/dispatch.routes";

const app = new Hono().route("/internal", internalRoutes).route("/", dispatchRoutes);
const SECRET = "agent-secret-for-tests";
const STAFF = "staff";
let hub = { id: "", lat: 0, lng: 0 };
let other = { id: "", code: "", lat: 0, lng: 0 };

const agent = async (method: string, path: string, body?: unknown, secret: string | null = SECRET) => {
  const res = await app.request(`/internal/agent${path}`, {
    method,
    headers: { "content-type": "application/json", ...(secret ? { "x-agent-secret": secret } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json()) as any;
  return { status: res.status, data: json.data, message: json.message };
};
const jobs = async () => (await agent("GET", "/next")).data.jobs as any[];
const step = async (id: string, kind: string) => agent("POST", `/dispatches/${id}/next`, { kind, detail: "vì sao" });
const send = async (orderIds: string[], driverId?: string) =>
  (await agent("POST", "/dispatches", { hubId: hub.id, orderIds, preferredDriverId: driverId })).data.id as string;
const no = (reason: Why["reason"], o: Partial<Why> = {}): Why => ({ reason, value: null, area: null, text: null, ...o });
const askedOf = async (id: string) => (await openOffer(id))?.driver_id ?? null;
const decline = async (id: string, driver: string, why?: Why) => {
  const o = await openOffer(id);
  assert.equal(o?.driver_id, driver, "the offer is theirs");
  await declineOffer(o!.id, driver, why);
};
const accept = async (id: string, driver: string) => acceptOffer((await openOffer(id))!.id, driver);

/** Parcels at the hub for buyers this many km north and east of it. */
const homes = async (name: string, n: number, north: number, east: number) => {
  const ids = Array.from({ length: n }, (_, i) => `${name}${i}`);
  for (const [i, id] of ids.entries()) {
    await makeParcel(id, { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" });
    await getDb().execute(sql`UPDATE shipments SET dest_lat = ${hub.lat + (north + i * 0.05) / 111}, dest_lng = ${hub.lng + east / 109} WHERE order_id = ${id}`);
  }
  return ids;
};
const ordersOf = async (id: string) =>
  (await rows(`SELECT s.order_id FROM dispatch_items i JOIN shipments s ON s.id = i.shipment_id WHERE i.dispatch_id = '${id}' AND i.active ORDER BY 1`)).map((r) => r.order_id);

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
  hub = (await rows(`SELECT id, lat, lng FROM hubs WHERE code = 'HCM-Q7'`))[0];
  other = (await rows(`SELECT id, code, lat, lng FROM hubs WHERE code <> 'HCM-Q7' ORDER BY (lat - ${hub.lat})^2 + (lng - ${hub.lng})^2 LIMIT 1`))[0];
});
after(async () => {
  setUserProfileLookup(null);
  delete process.env.AGENT_SECRET;
  delete process.env.DISPATCH_BORROW_KM;
  await teardownTestDb();
});
beforeEach(async () => {
  process.env.AGENT_SECRET = SECRET;
  process.env.DISPATCH_BORROW_KM = "40";
  setGpsStore(new MemoryGpsStore());
  clearNameCache();
  setUserProfileLookup(async (id) => ({ name: `tên ${id}`, email: `${id}@test.local` }));
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches", "agent_notes");
  await assignHubStaff(STAFF, "HCM-Q7");
});
afterEach(() => setNow(null));

test("the new routes need the assistant's secret", async () => {
  const id = "00000000-0000-4000-8000-000000000000";
  for (const [m, p] of [["GET", "/next"], ["POST", `/dispatches/${id}/next`], ["POST", `/offers/${id}/reading`]]) {
    assert.equal((await agent(m, p, m === "POST" ? {} : undefined, null)).status, 401, p);
  }
  assert.equal((await step(id, "wait")).status, 404);
  assert.equal((await step("abc", "wait")).status, 404);
});

test("a reason is stored with the numbers; the log has no words of theirs; an old page sends nothing", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await makeDriver("b", "HCM-Q7", { km: 1 });
  await makeDriver("c", "HCM-Q7", { km: 2 });
  const id = await send([...(await homes("north-", 2, 5, 0)), ...(await homes("east-", 2, 0, 5))]);
  const post = async (driver: string, body?: unknown) =>
    (await app.request(`/shipper/offers/${(await openOffer(id))!.id}/decline`, {
      method: "POST",
      headers: { "x-user-id": driver, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })).status;
  for (const bad of [
    { reason: "x" }, { reason: "many" }, { reason: "many", value: 0 }, { reason: "many", value: 4 }, { reason: "many", value: 1.5 }, { reason: "later", value: 20 },
    { reason: "direction", area: "S" }, { reason: "direction", area: "near" }, { reason: "other" }, { reason: "other", text: "x".repeat(201) },
  ]) {
    assert.equal(await post("a", bad), 400, JSON.stringify(bad));
  }
  assert.equal(await askedOf(id), "a", "a wrong reason answers nothing");
  const first = (await openOffer(id))!.id;
  assert.equal(await post("a", { reason: "other", text: "gọi 090 123 4567" }), 200);
  await declineOffer(first, "a", no("off")); // pressed twice
  assert.equal(await post("b", { reason: "direction", area: "E" }), 200);
  assert.equal(await post("c"), 200);
  const said = await rows(`SELECT driver_id, reason, reason_area, reason_facts->>'verdict' v, (reason_facts->>'count')::int n, (reason_facts->>'spread')::bool spread FROM dispatch_offers ORDER BY created_at`);
  assert.deepEqual(said.map((r) => [r.driver_id, r.reason, r.reason_area, r.v, r.n, r.spread]), [
    ["a", "other", null, "unclear", 4, true], ["b", "direction", "E", "confirmed", 4, true], ["c", null, null, null, null, null],
  ]);
  const log = JSON.stringify(await rows(`SELECT data FROM dispatch_log WHERE type = 'offer_declined'`));
  assert.match(log, /"area":"E"/);
  assert.doesNotMatch(log, /090|gọi/);
  const [job] = await jobs();
  assert.deepEqual(job.unread.map((u: any) => u.text), ["gọi [số]"]);
  const text = JSON.stringify(job);
  for (const s of ["lat", "lng", "Bí Mật", "buyer1", "seller1", "tên ", "north-0", "east-0"]) assert.ok(!text.includes(s), s);
});

test("8 parcels three ways, called too many: one direction each, and the one who complained is asked", async () => {
  for (const [i, d] of ["a", "b", "c"].entries()) await makeDriver(d, "HCM-Q7", { km: i, capacity: 14 });
  const ids = [...(await homes("n", 3, 5, 0)), ...(await homes("e", 3, 0, 5)), ...(await homes("s", 2, -5, 0))];
  const id = await send(ids);
  assert.equal((await jobs()).length, 0, "nobody said no yet");
  for (const d of ["a", "b", "c"]) await decline(id, d, no("many", { value: 2 }));
  const [job] = await jobs();
  assert.deepEqual([job.count, job.spread, job.areas, job.refusals[0].verdict], [8, true, { N: 3, E: 3, S: 2 }, "confirmed"]);
  await getDb().execute(sql`UPDATE dispatch_offers SET reason_facts = reason_facts || '{"verdict":"spread"}'`); // they usually take far more
  const [again] = await jobs();
  assert.deepEqual(again.options.map((o: any) => o.kind), ["areas", "smaller"]);
  const done = await step(id, "areas");
  assert.equal(done.status, 201);
  const news: string[] = done.data.dispatchIds;
  assert.equal(news.length, 3);
  const loads = await Promise.all(news.map(ordersOf));
  assert.deepEqual(loads.flat().sort(), [...ids].sort());
  for (const l of loads) assert.equal(new Set(l.map((o) => o[0])).size, 1, "one direction");
  assert.deepEqual((await Promise.all(news.map(askedOf))).sort(), ["a", "b", "c"], "3 parcels one way suit someone who said 2");
  assert.equal((await step(id, "areas")).status, 409, "only once");
});

test("what they usually take decides whether it really was too many", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  for (let i = 0; i < 3; i++) {
    const d = await createDispatch(STAFF, await homes(`h${i}-`, 6, 3, 0), "a");
    await accept(d.id, "a");
    await getDb().execute(sql`UPDATE shipment_legs SET carrier_done_at = now(), status = 'done' WHERE carrier_id = 'a'`);
  }
  const id = await send([...(await homes("n", 3, 5, 0)), ...(await homes("s", 3, -5, 0))]);
  await decline(id, "a", no("many", { value: 3 }));
  const [job] = await jobs();
  assert.deepEqual([job.refusals[0].usual, job.refusals[0].verdict], [6, "spread"]);
});

test("really too many one way: as many as they said, and the rest stays a load", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  const ids = await homes("n", 7, 5, 0);
  const id = await send(ids);
  await decline(id, "a", no("many", { value: 5 }));
  const [job] = await jobs();
  assert.deepEqual(job.options.map((o: any) => [o.kind, o.loads[0].count, o.left]), [["smaller", 5, 2]]);
  const { data } = await step(id, "smaller");
  const loads = await Promise.all((data.dispatchIds as string[]).map(ordersOf));
  assert.deepEqual(loads.map((l) => l.length), [5, 2]);
  assert.equal(await askedOf(data.dispatchIds[0]), "a");
  await decline(data.dispatchIds[0], "a"); // and no reason this time
  assert.equal(await askedOf(data.dispatchIds[0]), null);
});

test("someone who said later gets the whole load back when the time comes, and only then", async () => {
  let at = new Date();
  setNow(() => at);
  await makeDriver("a", "HCM-Q7", { km: 0 });
  const id = await send(await homes("n", 3, 5, 0));
  await decline(id, "a", no("later", { value: 15 }));
  assert.deepEqual((await jobs())[0].options.map((o: any) => [o.kind, o.waitMin]), [["wait", 15]]);
  assert.equal((await step(id, "wait")).status, 201);
  assert.equal((await jobs()).length, 0, "left alone meanwhile");
  at = new Date(at.getTime() + 16 * 60_000);
  assert.deepEqual((await jobs())[0].options.map((o: any) => o.kind), ["smaller"]);
  await step(id, "smaller");
  assert.equal(await askedOf(id), "a");
});

test("after three tries nothing is divided any more", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  const id = await send(await homes("n", 6, 5, 0));
  await decline(id, "a", no("many", { value: 3 }));
  await getDb().execute(sql`UPDATE dispatches SET tries = 3 WHERE id = ${id}`);
  assert.equal((await jobs()).length, 0);
  assert.equal((await step(id, "smaller")).status, 409);
});

test("off means off for the assistant's loads, until they turn up again; the hub may still ask", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await makeDriver("b", "HCM-Q7", { km: 3 });
  const id = await send(await homes("x", 1, 5, 0));
  await decline(id, "a", no("off"));
  assert.equal(await askedOf(await send(await homes("y", 1, 5, 0))), null, "b is answering the first one");
  await accept(id, "b");
  const hubs1 = await createDispatch(STAFF, await homes("z", 1, 5, 0), "a");
  await decline(hubs1.id, "a");
  const later = await send(await homes("w", 1, 5, 0), "a");
  assert.notEqual(await askedOf(later), "a");
  await setDuty("a", false);
  await setDuty("a", true);
  await tickDispatches();
  const asked = await rows(`SELECT driver_id FROM dispatch_offers WHERE status = 'open'`);
  assert.ok(asked.some((r) => r.driver_id === "a"));
});

test("parcels without a place are never lost", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  const ids = await homes("n", 6, 5, 0);
  await getDb().execute(sql`UPDATE shipments SET dest_lat = NULL, dest_lng = NULL WHERE order_id IN ('n4', 'n5')`);
  const id = await send(ids);
  await decline(id, "a", no("many", { value: 5 }));
  const [job] = await jobs();
  assert.deepEqual([job.count, job.options[0].loads[0].count, job.options[0].left], [6, 4, 2]);
  const { data } = await step(id, "smaller");
  assert.deepEqual((await Promise.all((data.dispatchIds as string[]).map(ordersOf))).flat().sort(), ids);
});

const lender = (id = "l", o: Parameters<typeof makeDriver>[2] = {}) => makeDriver(id, other.code, { capacity: 20, ...o });

test("nobody left at the hub: a free shipper nearby is asked, agrees alone, and can do the whole job", async () => {
  await assignHubStaff("staff2", other.code);
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await lender();
  const ids = await homes("n", 3, 5, 0);
  const id = await send(ids);
  assert.equal(await askedOf(id), "a");
  await decline(id, "a", no("off"));
  const [job] = await jobs();
  assert.deepEqual(job.options.map((o: any) => [o.kind, o.lenders]), [["borrow", 1]]);
  assert.equal((await step(id, "borrow")).status, 201);
  assert.equal(await askedOf(id), "l", "a is not asked again");
  const offer = await currentOffer("l");
  assert.ok(offer?.helps && offer.from === offer.helps);
  assert.deepEqual(offer!.areas, { N: 3 });
  await accept(id, "l");
  const theirs = await hubNotes("staff2");
  assert.deepEqual(theirs.map((n) => [n.kind, n.dispatchId, n.data.count, n.data.hubCode]), [["lent", null, 3, "HCM-Q7"]]);
  assert.ok((await hubNotes(STAFF)).some((n) => n.kind === "borrowing"));
  assert.equal((await listShipperJobs("l"))!.workHub?.code, "HCM-Q7");
  const r = await handOver(STAFF, id, ids);
  assert.deepEqual(r.failed, []);
  await completeDelivery("n0", "l", "delivered");
  await completeDelivery("n1", "l", "failed", "khách vắng");
  const [back] = await rows(`SELECT s.status, h.code FROM shipments s JOIN shipment_legs g ON g.shipment_id = s.id AND g.mode = 'last_mile' JOIN hubs h ON h.id = g.from_hub_id WHERE s.order_id = 'n1' ORDER BY g.seq DESC LIMIT 1`);
  assert.deepEqual([back.status, back.code], ["at_hub", "HCM-Q7"]);
  await completeDelivery("n2", "l", "delivered");
  assert.equal((await listShipperJobs("l"))!.workHub, null);
});

test("who is not borrowed: too far, carrying something, off, a truck, or needed at home", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  const id = await send(await homes("n", 2, 5, 0));
  await decline(id, "a", no("off"));
  const lenders = async () => (await jobs())[0]?.options.find((o: any) => o.kind === "borrow")?.lenders ?? 0;
  assert.equal(await lenders(), 0);
  await lender("busy");
  await load("busy", 1);
  await lender("resting", { onDuty: false });
  await lender("truck", { kind: "truck" });
  assert.equal(await lenders(), 0);
  await lender("free");
  assert.equal(await lenders(), 1);
  process.env.DISPATCH_BORROW_KM = "1";
  assert.equal(await lenders(), 0);
  process.env.DISPATCH_BORROW_KM = "40";
  // Their own hub gets a parcel for a buyer that "busy" (19 places left) can still take.
  await getDb().execute(sql`UPDATE shippers SET capacity = 1 WHERE user_id = 'busy'`);
  assert.equal(await lenders(), 1);
  await getDb().execute(sql`WITH s AS (INSERT INTO shipments (order_id, status, current_leg_seq) VALUES ('home', 'at_hub', 0) RETURNING id)
    INSERT INTO shipment_legs (shipment_id, seq, from_hub_id, mode, status, planned_min) SELECT id, 1, ${other.id}, 'last_mile', 'pending', 1 FROM s`);
  assert.equal(await lenders(), 0, "the last one with room stays home");
});

test("a lender who took something at home meanwhile is let off, and the load goes on", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await lender("l");
  await lender("m");
  const id = await send(await homes("n", 2, 5, 0));
  await decline(id, "a", no("off"));
  await step(id, "borrow");
  const first = (await askedOf(id))!;
  await load(first, 1);
  await assert.rejects(accept(id, first), /không giúp được/);
  assert.equal(await askedOf(id), first === "l" ? "m" : "l");
});

test("a hub without any shipper of its own can borrow", async () => {
  await lender();
  const id = await send(await homes("n", 2, 5, 0));
  assert.ok(id);
  assert.deepEqual((await jobs())[0].options.map((o: any) => o.kind), ["borrow"]);
  await step(id, "borrow");
  assert.equal(await askedOf(id), "l");
});

test("the assistant leaves the hub's own loads alone, and those the hub sends out again", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  const own = await createDispatch(STAFF, await homes("h", 6, 5, 0));
  await decline(own.id, "a", no("many", { value: 3 }));
  assert.equal((await jobs()).length, 0);
  assert.equal((await step(own.id, "smaller")).status, 409);
  const id = await send(await homes("n", 6, 5, 0));
  assert.equal(await askedOf(id), null, "a said three at most");
  assert.equal((await jobs()).length, 1);
  await retryDispatch(STAFF, id);
  assert.equal(await askedOf(id), "a", "the hub asks everyone");
  assert.equal((await jobs()).length, 0);
});

test("what they said about these parcels counts, not what they said later about another one", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  const id = await send(await homes("n", 10, 5, 0));
  await decline(id, "a", no("many", { value: 5 }));
  const single = await send(await homes("x", 1, 5, 0));
  await decline(single, "a", no("far"));
  const of = async () => (await jobs()).find((j) => j.dispatchId === id);
  assert.deepEqual((await of()).options.map((o: any) => [o.kind, o.loads[0].count, o.left]), [["smaller", 5, 5]]);
  const { data } = await step(id, "smaller");
  assert.equal(await askedOf(data.dispatchIds[0]), "a");
  assert.equal((await ordersOf(data.dispatchIds[0])).length, 5);
});

test("going off duty for today counts for every load, whatever was said before", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  const id = await send(await homes("n", 10, 5, 0));
  await decline(id, "a", no("many", { value: 5 }));
  await decline(await send(await homes("x", 1, 5, 0)), "a", no("off"));
  assert.equal((await jobs()).some((j) => j.options.length > 0), false);
});

test("one or two parcels are not picked off a big load while other hubs can still be asked", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await lender();
  const id = await send(await homes("n", 10, 5, 0));
  await decline(id, "a", no("many", { value: 2 }));
  assert.deepEqual((await jobs())[0].options.map((o: any) => o.kind), ["borrow"]);
  await step(id, "borrow");
  assert.equal((await ordersOf(id)).length, 10);
  await decline(id, "l", no("off"));
  assert.deepEqual((await jobs())[0].options.map((o: any) => [o.kind, o.loads[0].count]), [["smaller", 2]], "nobody else is left to ask");
});

test("loads waiting for the same lenders go to them as one", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await lender();
  const one = await send(await homes("x", 1, 5, 0));
  await decline(one, "a", no("off"));
  const many = await send(await homes("n", 9, 5, 0));
  const own = await createDispatch(STAFF, await homes("h", 1, 5, 0));
  await decline(own.id, "a");
  assert.deepEqual((await jobs()).map((j) => [j.dispatchId, j.count]), [[many, 9], [one, 1]], "the biggest first");
  const { status, data } = await step(one, "borrow");
  assert.equal(status, 201);
  assert.equal(data.dispatchIds.length, 1);
  const [all] = data.dispatchIds;
  assert.equal((await ordersOf(all)).length, 10);
  assert.equal(await askedOf(all), "l");
  assert.deepEqual(await ordersOf(own.id), ["h0"], "the hub's own load stays as it is");
  assert.equal((await step(many, "borrow")).status, 409);
  assert.deepEqual((await rows(`SELECT status FROM dispatches WHERE id IN ('${one}', '${many}')`)).map((r) => r.status), ["cancelled", "cancelled"]);
  const [note] = (await hubNotes(STAFF)).filter((n) => n.kind === "borrowing");
  assert.deepEqual([note.dispatchId, note.data.count], [all, 10]);
  await accept(all, "l");
});

test("only as many loads are joined as a lender has room for", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await lender("l", { capacity: 7 });
  const first = await send(await homes("n", 5, 5, 0));
  await decline(first, "a", no("off"));
  const big = await send(await homes("b", 4, 5, 0));
  const small = await send(await homes("s", 2, 5, 0));
  const { data } = await step(first, "borrow");
  assert.equal((await ordersOf(data.dispatchIds[0])).length, 7);
  assert.equal((await ordersOf(big)).length, 4);
  assert.equal((await ordersOf(small)).length, 0);
});

test("rather than waiting for someone, other hubs are asked first; waiting is for when none of them takes it", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await lender();
  for (const min of [15, 60]) {
    const id = await send(await homes(`n${min}-`, 11, 5, 0));
    await decline(id, "a", no("later", { value: min }));
    const late = await send(await homes(`x${min}-`, 1, 5, 0)); // nobody was asked about this one
    assert.deepEqual((await jobs()).map((j) => j.options.map((o: any) => o.kind)), [["borrow"], ["borrow"]], `${min} minutes`);
    assert.equal((await step(id, "wait")).status, 409);
    const { data } = await step(id, "borrow");
    assert.equal((await ordersOf(data.dispatchIds[0])).length, 12);
    assert.equal((await ordersOf(late)).length, 0);
    await decline(data.dispatchIds[0], "l", no("many", { value: 1 }));
    assert.equal((await jobs())[0].options.at(-1).kind, "wait");
    await resetTables("shipments", "dispatch_log", "dispatches", "agent_notes");
  }
});

test("a wait ends when someone turns up: the one who said later, or a lender", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await lender("l", { onDuty: false });
  const id = await send(await homes("n", 3, 5, 0));
  await decline(id, "a", no("later", { value: 60 }));
  await step(id, "wait");
  assert.equal((await jobs()).length, 0);
  await setDuty("l", true);
  assert.deepEqual((await jobs())[0].options.map((o: any) => o.kind), ["borrow"]);
  await setDuty("l", false);
  await step(id, "wait");
  await setDuty("a", false);
  assert.equal((await jobs()).length, 0, "going off changes nothing");
  await setDuty("a", true);
  const [job] = await jobs();
  assert.deepEqual([job.options[0].kind, job.options[0].loads[0].count], ["smaller", 3]);
  await step(id, "smaller");
  assert.equal(await askedOf(id), "a");
});

test("a hub taking in a delivery is left to finish, but not for ever", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  process.env.DISPATCH_SETTLE_SEC = "20";
  try {
    let at = new Date();
    setNow(() => at);
    const came = async (id: string, secAgo: number) =>
      getDb().execute(sql`UPDATE shipment_legs g SET arrived_at = ${new Date(at.getTime() - secAgo * 1000)} FROM shipments s WHERE s.id = g.shipment_id AND g.seq = s.current_leg_seq AND s.order_id = ${id}`);
    const seen = async () => [(await agent("GET", "/queue")).data.parcels.length, (await agent("GET", "/plans")).data.jobs.reduce((n: number, j: any) => n + j.count, 0)];
    const ids = await homes("n", 4, 5, 0);
    await came("n0", 3600); // left over from this morning
    for (const [i, id] of ids.slice(1).entries()) await came(id, 30 - i * 12); // 30, 18 and 6 seconds ago
    assert.deepEqual(await seen(), [0, 0]);
    at = new Date(at.getTime() + 15_000);
    assert.deepEqual(await seen(), [4, 4], "nothing new for 21 seconds");
    const more = await homes("m", 12, 5, 0);
    for (const [i, id] of more.entries()) await came(id, 5 + i * 12);
    assert.equal((await seen())[0], 16, "coming in for over two minutes");
  } finally {
    process.env.DISPATCH_SETTLE_SEC = "0";
  }
});

test("loads left waiting while a lender answers are looked at again, and a lender already coming takes more", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await lender("l");
  const first = await send(await homes("n", 4, 5, 0));
  await decline(first, "a", no("later", { value: 60 }));
  await step(first, "borrow");
  const ids: string[] = [];
  for (const o of ["x", "y"]) ids.push(await send(await homes(o, 2, 5, 0)));
  for (const j of await jobs()) {
    assert.deepEqual(j.options.map((o: any) => o.kind), ["wait"], "the only lender is busy answering");
    await step(j.dispatchId, "wait");
  }
  assert.equal((await jobs()).length, 0);
  await accept(first, "l");
  const again = await jobs();
  assert.deepEqual(again.map((j) => j.options[0].kind), ["borrow", "borrow"]);
  const { data } = await step(ids[0], "borrow");
  assert.equal((await ordersOf(data.dispatchIds[0])).length, 4, "both go along");
  assert.equal(await askedOf(data.dispatchIds[0]), "l");
  await accept(data.dispatchIds[0], "l");
  assert.equal((await rows(`SELECT count(*)::int n FROM shipment_legs WHERE carrier_id = 'l'`))[0].n, 8);
  assert.deepEqual((await handOver(STAFF, first, await ordersOf(first))).failed, []);
  const late = await send(await homes("z", 1, 5, 0));
  assert.deepEqual((await jobs()).find((j) => j.dispatchId === late).options.map((o: any) => o.kind), ["wait"], "gone with the first ones");
});

test("a lender with no room left is not asked for more", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await lender("l", { capacity: 4 });
  const first = await send(await homes("n", 3, 5, 0));
  await decline(first, "a", no("off"));
  await step(first, "borrow");
  await accept(first, "l");
  const two = await send(await homes("x", 2, 5, 0));
  await step(two, "borrow");
  assert.equal(await askedOf(two), null);
  const one = await send(await homes("y", 1, 5, 0));
  await step(one, "borrow");
  assert.equal(await askedOf(one), "l");
  await accept(one, "l");
  assert.equal((await jobs()).some((j) => j.options.some((o: any) => o.kind === "borrow")), false);
});

test("divided loads are not joined again, and a divided one counts as a try", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  const id = await send(await homes("n", 6, 5, 0));
  await decline(id, "a", no("many", { value: 3 }));
  const { data } = await step(id, "smaller");
  await decline(data.dispatchIds[0], "a", no("off"));
  assert.equal((await agent("POST", "/dispatches/group", { dispatchIds: data.dispatchIds })).status, 409);
  assert.deepEqual((await rows(`SELECT tries FROM dispatches WHERE id IN ('${data.dispatchIds.join("','")}') ORDER BY tries`)).map((r) => r.tries), [1, 1]);
});

test("one way only gets that way; who wrote why in words is not asked for what is over", async () => {
  for (const [i, d] of ["a", "b", "c"].entries()) await makeDriver(d, "HCM-Q7", { km: i, capacity: 20 });
  const id = await send([...(await homes("n", 3, 5, 0)), ...(await homes("e", 3, 0, 5)), ...(await homes("s", 2, -5, 0))]);
  await decline(id, "a", no("many", { value: 2 }));
  await decline(id, "b", no("direction", { area: "N" }));
  await decline(id, "c", no("other", { text: "xe hư rồi" }));
  const { data } = await step(id, "areas");
  const asked = await Promise.all((data.dispatchIds as string[]).map(async (x) => [await askedOf(x), (await ordersOf(x)).join()]));
  assert.deepEqual(asked.sort(), [["a", "e0,e1,e2"], ["b", "n0,n1,n2"], [null, "s0,s1"]].sort());
});

test("a parcel the hub took back is not divided along", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  const id = await send(await homes("n", 6, 5, 0));
  await decline(id, "a", no("many", { value: 3 }));
  await jobs();
  await getDb().execute(sql`UPDATE dispatch_items SET active = false WHERE shipment_id = (SELECT id FROM shipments WHERE order_id = 'n5')`);
  const { data } = await step(id, "smaller");
  assert.deepEqual((await Promise.all((data.dispatchIds as string[]).map(ordersOf))).flat().sort(), ["n0", "n1", "n2", "n3", "n4"]);
});

test("a typed reason counts once the assistant has read it; unreadable ones are not read twice", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await makeDriver("b", "HCM-Q7", { km: 1 });
  const id = await send(await homes("n", 6, 5, 0));
  await decline(id, "a", no("other", { text: "chừng 4 đơn thôi" }));
  await decline(id, "b", no("other", { text: "hic" }));
  const [job] = await jobs();
  assert.deepEqual([job.unread.length, job.options.length], [2, 0]);
  const of = (text: string) => job.unread.find((u: any) => u.text === text).offerId;
  assert.equal((await agent("POST", `/offers/${of("chừng 4 đơn thôi")}/reading`, { reason: "other", text: "x" })).status, 400);
  assert.deepEqual((await agent("POST", `/offers/${of("chừng 4 đơn thôi")}/reading`, { reason: "many", value: 4 })).data, { saved: true });
  assert.deepEqual((await agent("POST", `/offers/${of("chừng 4 đơn thôi")}/reading`, { reason: "off" })).data, { saved: false });
  assert.deepEqual((await agent("POST", `/offers/${of("hic")}/reading`, { reason: null })).data, { saved: true });
  const [now1] = await jobs();
  assert.deepEqual([now1.unread, now1.options.map((o: any) => [o.kind, o.loads[0].count, o.loads[0].driverCode])], [[], [["smaller", 4, "A"]]]);
});

test("a load for another hub: who takes fewer gets fewer, without directions or lenders", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  const ids = ["t0", "t1", "t2", "t3", "t4"];
  for (const o of ids) await makeParcel(o, { city: "Cần Thơ", atHub: "HCM-Q7" });
  await makeDriver("lender", other.code, { km: 0 });
  const id = await send(ids);
  const offer = (await openOffer(id))!;
  for (const bad of [no("far"), no("direction", { area: "N" })]) await assert.rejects(declineOffer(offer.id, "a", bad), /không hợp lệ/);
  await decline(id, "a", no("many", { value: 2 }));
  const [job] = await jobs();
  assert.deepEqual([job.spread, job.areas, job.options.map((o: any) => [o.kind, o.loads.map((l: any) => l.count), o.left])], [false, {}, [["smaller", [2], 3]]]);
  const { status, data } = await step(id, "smaller");
  assert.equal(status, 201);
  assert.equal(await askedOf(data.dispatchIds[0]), "a");
  assert.equal((await ordersOf(data.dispatchIds[0])).length, 2);
  assert.equal(await askedOf(data.dispatchIds[1]), null, "what is over is too many for them");
});

test("a load for another hub waits for who said later, and is listed as resting", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await makeParcel("t", { city: "Cần Thơ", atHub: "HCM-Q7" });
  const id = await send(["t"]);
  await decline(id, "a", no("later", { value: 15 }));
  assert.deepEqual((await jobs())[0].options.map((o: any) => o.kind), ["wait"]);
  assert.equal((await step(id, "wait")).status, 201);
  const r = (await agent("GET", "/next")).data;
  assert.deepEqual([r.jobs, r.resting], [[], [id]]);
  const t = Date.now() + 16 * 60_000;
  setNow(() => new Date(t));
  await tickDispatches();
  assert.equal(await askedOf(id), null);
  assert.equal((await step(id, "smaller")).status, 201);
  assert.equal(await askedOf(id), "a");
});

test("words that mean too far say nothing about a load for another hub", async () => {
  await makeDriver("a", "HCM-Q7", { km: 0 });
  await makeParcel("t", { city: "Cần Thơ", atHub: "HCM-Q7" });
  const id = await send(["t"]);
  const offer = (await openOffer(id))!;
  await decline(id, "a", no("other", { text: "xa lắm" }));
  assert.equal((await jobs())[0].unread.length, 1);
  assert.equal((await agent("POST", `/offers/${offer.id}/reading`, { reason: "far" })).status, 201);
  assert.deepEqual(await jobs(), []);
});
