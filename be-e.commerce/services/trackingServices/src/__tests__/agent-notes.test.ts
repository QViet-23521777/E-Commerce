import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { makeDriver, makeParcel, openOffer, rows } from "./helpers/dispatch";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setUserProfileLookup } from "../lookup/users";
import { assignHubStaff, setNow } from "../services/shipments";
import { createDispatch, declineOffer } from "../dispatch/engine";
import { clearNameCache } from "../dispatch/views";
import trackingRoutes, { internalRoutes } from "../routes/tracking.routes";

const app = new Hono().route("/api/tracking", trackingRoutes).route("/internal", internalRoutes);
const SECRET = "agent-secret-for-tests";
const STAFF = "staff";
const NEAR = { city: "Quận 7, TP. Hồ Chí Minh", atHub: "HCM-Q7" };

const send = async (path: string, init: { method?: string; user?: string; secret?: string | null; body?: unknown }) => {
  const res = await app.request(path, {
    method: init.method ?? "POST",
    headers: {
      "content-type": "application/json",
      ...(init.user ? { "x-user-id": init.user } : {}),
      ...(init.secret === null ? {} : { "x-agent-secret": init.secret ?? SECRET }),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  const json = (await res.json()) as any;
  return { status: res.status, data: json.data, message: json.message };
};
const asStaff = (path: string) => send(`/api/tracking${path}`, { method: "GET", user: STAFF, secret: null });
const asDriver = (path: string, user: string, method = "GET", body?: unknown) =>
  send(`/api/tracking${path}`, { method, user, secret: null, body });
const note = (body: Record<string, unknown>) => send("/internal/agent/notes", { body });
const retry = (id: string, secret?: string | null) => send(`/internal/agent/dispatches/${id}/retry`, { secret, body: {} });
const hubIdOf = async (code: string) => (await rows(`SELECT id FROM hubs WHERE code = '${code}'`))[0].id as string;

/** One last-mile parcel at HCM-Q7 whose only driver, "a", said no: the dispatch waits. */
const stuck = async (): Promise<string> => {
  await makeParcel("o1", NEAR);
  await makeDriver("a", "HCM-Q7");
  const d = await createDispatch(STAFF, ["o1"]);
  await declineOffer((await openOffer(d.id))!.id, "a");
  return d.id;
};

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(async () => {
  setUserProfileLookup(null);
  delete process.env.AGENT_SECRET;
  await teardownTestDb();
});
beforeEach(async () => {
  process.env.AGENT_SECRET = SECRET;
  setGpsStore(new MemoryGpsStore());
  clearNameCache();
  setUserProfileLookup(async (id) => ({ name: `tên ${id}`, email: `${id}@test.local` }));
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches", "agent_notes");
  await assignHubStaff(STAFF, "HCM-Q7");
});
afterEach(() => setNow(null));

test("the assistant's routes need its own secret, and are off while none is set", async () => {
  const id = await stuck();
  assert.equal((await retry(id, null)).status, 401);
  assert.equal((await retry(id, "wrong")).status, 401);
  // A hub worker's identity is not the assistant's.
  assert.equal((await send(`/internal/agent/dispatches/${id}/retry`, { user: STAFF, secret: null })).status, 401);
  delete process.env.AGENT_SECRET;
  assert.equal((await retry(id, "")).status, 401);
  assert.equal((await retry(id)).status, 401);
});

test("asking everyone again starts a new round, tells the hub why, and is limited", async () => {
  const id = await stuck();
  const done = await retry(id);
  assert.equal(done.status, 200);
  assert.equal(done.data.offeredTo, "a");
  const [d] = await rows(`SELECT round FROM dispatches WHERE id = '${id}'`);
  assert.equal(d.round, 2);

  const notes = (await asStaff("/hub/agent-notes")).data;
  assert.deepEqual(notes.map((n: any) => [n.kind, n.data.count]), [["retried", 1]]);
  const pushed = await rows(`SELECT payload FROM outbox WHERE payload->>'kind' = 'agent_note'`);
  assert.deepEqual(pushed.map((p) => p.payload.recipients), [[STAFF]]);

  // Again right away: refused, and the round it would have started is rolled back.
  const again = await retry(id);
  assert.equal(again.status, 429);
  const [after] = await rows(`SELECT round FROM dispatches WHERE id = '${id}'`);
  assert.equal(after.round, 2);
});

test("a driver who is off is asked once; the ask disappears when they turn on", async () => {
  const id = await stuck();
  await makeDriver("b", "HCM-Q7", { onDuty: false });
  const hubId = await hubIdOf("HCM-Q7");
  const ask = { hubId, dispatchId: id, driverId: "b", kind: "asked_on_duty", data: { count: 1 } };

  assert.deepEqual((await note(ask)).data, { saved: true });
  const seen = (await asDriver("/shipper/agent-asks", "b")).data;
  assert.deepEqual(seen.map((s: any) => [s.hubCode, s.count]), [["HCM-Q7", 1]]);
  // Nobody else reads it, the hub's list does not hold it.
  assert.deepEqual((await asDriver("/shipper/agent-asks", "a")).data, []);
  assert.deepEqual((await asStaff("/hub/agent-notes")).data, []);
  const pushed = await rows(`SELECT payload FROM outbox WHERE payload->>'kind' = 'agent_note'`);
  assert.deepEqual(pushed.map((p) => p.payload.recipients), [["b"]]);

  assert.deepEqual((await note(ask)).data, { saved: false }, "the same dispatch twice");
  // Only the driver turns it on.
  await asDriver("/shipper/duty", "b", "PUT", { on: true });
  assert.deepEqual((await asDriver("/shipper/agent-asks", "b")).data, []);
  // Someone already on is never asked.
  assert.deepEqual((await note({ ...ask, driverId: "a" })).data, { saved: false });
});

test("a driver is asked at most three times an hour, and not for a dispatch someone took", async () => {
  await makeDriver("b", "HCM-Q7", { onDuty: false });
  const hubId = await hubIdOf("HCM-Q7");
  for (let i = 0; i < 3; i++) {
    assert.deepEqual((await note({ hubId, driverId: "b", kind: "asked_on_duty" })).data, { saved: true });
  }
  assert.deepEqual((await note({ hubId, driverId: "b", kind: "asked_on_duty" })).data, { saved: false });

  await resetTables("agent_notes");
  const id = await stuck();
  await note({ hubId, dispatchId: id, driverId: "b", kind: "asked_on_duty" });
  await rows(`UPDATE dispatches SET status = 'cancelled' WHERE id = '${id}'`);
  assert.deepEqual((await asDriver("/shipper/agent-asks", "b")).data, []);
});

test("the hub hears the same need once in a while, not on every pass", async () => {
  const id = await stuck();
  const hubId = await hubIdOf("HCM-Q7");
  const need = { hubId, dispatchId: id, kind: "needs_more", data: { needKind: "shipper", minFree: 1 } };
  assert.deepEqual((await note(need)).data, { saved: true });
  assert.deepEqual((await note(need)).data, { saved: false });
  const advice = { hubId, dispatchId: id, kind: "advice", detail: "NGUYÊN NHÂN: ..." };
  assert.deepEqual((await note(advice)).data, { saved: true });
  assert.deepEqual((await note(advice)).data, { saved: false });
  const kinds = (await asStaff("/hub/agent-notes")).data.map((n: any) => n.kind);
  assert.deepEqual(kinds, ["advice", "needs_more"]);
});

test("only known fields are stored; a driver never gets the assistant's own words", async () => {
  const id = await stuck();
  await makeDriver("b", "HCM-Q7", { onDuty: false });
  const hubId = await hubIdOf("HCM-Q7");
  const other = await hubIdOf("HCM-SORT");
  const refused = [
    { hubId, kind: "advice", data: { phone: "0909" } },
    { hubId, kind: "advice", data: { count: -1 } },
    { hubId, kind: "sudo" },
    { hubId: "nope", kind: "advice" },
    { hubId, driverId: "b", kind: "asked_on_duty", detail: "xin chào" },
    { hubId, driverId: "b", kind: "advice" },
    { hubId, kind: "asked_on_duty" },
    { hubId, kind: "advice", detail: "x".repeat(2001) },
  ];
  for (const body of refused) assert.equal((await note(body)).status, 400, JSON.stringify(body));
  assert.equal((await note({ hubId: other, dispatchId: id, kind: "advice" })).status, 404);
  assert.equal((await note({ hubId, driverId: "ghost", kind: "asked_on_duty" })).status, 404);
  assert.equal((await rows(`SELECT count(*)::int AS n FROM agent_notes`))[0].n, 0);
});

test("a hub worker reads only their own hub's notes; others are refused", async () => {
  const id = await stuck();
  await note({ hubId: await hubIdOf("HCM-Q7"), dispatchId: id, kind: "advice", detail: "x" });
  await assignHubStaff("sorter", "HCM-SORT");
  assert.deepEqual((await send("/api/tracking/hub/agent-notes", { method: "GET", user: "sorter", secret: null })).data, []);
  assert.equal((await send("/api/tracking/hub/agent-notes", { method: "GET", user: "nobody", secret: null })).status, 403);
});

test("a hub worker asks their own driver who is off, not too often", async () => {
  const id = await stuck();
  await makeDriver("b", "HCM-Q7", { onDuty: false });
  await makeDriver("far", "DNAI", { onDuty: false });
  const ask = (driver: string, body: unknown = { dispatchId: id }, user = STAFF) =>
    send(`/api/tracking/hub/drivers/${driver}/ask`, { user, secret: null, body });
  // The assistant asked already; a person may still follow up.
  await note({ hubId: await hubIdOf("HCM-Q7"), dispatchId: id, driverId: "b", kind: "asked_on_duty" });
  const done = await ask("b");
  assert.equal(done.status, 201);
  assert.deepEqual(done.data, { code: "B" });
  assert.equal((await asDriver("/shipper/agent-asks", "b")).data[0].count, 1);
  assert.deepEqual((await asStaff("/hub/agent-notes")).data.map((n: any) => [n.kind, n.data.driverCode]), [["asked_driver", "B"]]);
  assert.equal((await ask("b")).status, 429);
  setNow(() => new Date(Date.now() + 6 * 60_000));
  assert.equal((await ask("b", {})).status, 201, "without a load");

  assert.equal((await ask("a")).status, 409, "already taking work");
  assert.equal((await ask("far")).status, 404, "another hub's driver");
  assert.equal((await ask("b", { dispatchId: "x" })).status, 400);
  assert.equal((await ask("b", {}, "nobody")).status, 403);
  await rows(`UPDATE dispatches SET status = 'cancelled' WHERE id = '${id}'`);
  assert.equal((await ask("b")).status, 409);
});
