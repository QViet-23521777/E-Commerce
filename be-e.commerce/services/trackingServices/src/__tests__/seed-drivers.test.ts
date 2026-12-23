import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { makeParcel, openOffer, rows } from "./helpers/dispatch";
import { MemoryGpsStore, setGpsStore } from "../gps/store";
import { setSellerAddressLookup } from "../lookup/seller";
import { assignHubStaff, scan, setNow } from "../services/shipments";
import { assignShipper, completeDelivery } from "../services/shippers";
import { setDuty, updateProfile } from "../dispatch/drivers";
import { createDispatch, tickDispatches } from "../dispatch/engine";
import { handOver } from "../dispatch/custody";
import { StaffManifestEntry, hubsWithoutCarrier, hubsWithoutShipperOnDuty, seedDrivers } from "../scripts/seedDrivers";

/** What seedStaffAccounts prints, with made-up user ids. */
const manifest = async (): Promise<StaffManifestEntry[]> => {
  const hubs = await rows(`SELECT code, type FROM hubs`);
  const real = (c: string) => c === "HCM-Q7" || c === "DNAI";
  return hubs.flatMap(({ code, type }) => [
    ...(real(code) ? [] : [{ userId: `kho.${code}`, role: "hub_staff" as const, hubCode: code }]),
    { userId: `xe.${code}`, role: "shipper" as const, kind: "truck" as const, hubCode: code },
    ...(type === "delivery" && !real(code)
      ? [{ userId: `ship.${code}`, role: "shipper" as const, kind: "shipper" as const, hubCode: code }]
      : []),
  ]);
};
const driver = async (id: string) => (await rows(`SELECT s.*, h.code hub FROM shippers s JOIN hubs h ON h.id = s.hub_id WHERE user_id = '${id}'`))[0];

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(async () => {
  setSellerAddressLookup(null);
  await teardownTestDb();
});
beforeEach(async () => {
  setGpsStore(new MemoryGpsStore());
  await resetTables("shipments", "hub_staff", "shippers", "outbox", "dispatch_log", "dispatches");
  await assignHubStaff("real-staff", "HCM-Q7");
  await assignShipper("real-shipper", "HCM-Q7");
  await assignHubStaff("real-dnai", "DNAI");
});
afterEach(() => {
  setNow(null);
  delete process.env.REQUIRE_CARRIER;
});

test("after seeding, every hub has someone to carry parcels", async () => {
  assert.equal((await hubsWithoutCarrier()).length, 21);
  assert.deepEqual(await seedDrivers(await manifest()), { staff: 20, drivers: 32 });
  assert.deepEqual(await hubsWithoutCarrier(), []);
});

test("sample drivers are on duty, auto_accept, with a plate and a code", async () => {
  await seedDrivers(await manifest());
  const samples = await rows(`SELECT * FROM shippers WHERE user_id LIKE '%.%'`);
  assert.equal(samples.length, 32);
  assert.ok(samples.every((s) => s.on_duty && s.auto_accept && s.plate && s.code && s.vehicle_type));
  const truck = await driver("xe.DN");
  assert.deepEqual([truck.kind, truck.capacity, truck.hub], ["truck", 300, "DN"]);
});

test("existing people at HCM-Q7 and DNAI keep their hub, kind and code", async () => {
  const was = await driver("real-shipper");
  await seedDrivers(await manifest());
  assert.deepEqual(await driver("real-shipper"), was);
});

test("running twice adds nothing and keeps plates, hubs and a duty switch someone changed", async () => {
  await seedDrivers(await manifest());
  await setDuty("xe.DN", false);
  await updateProfile("xe.DN", { plate: "43C-1" });
  await assignShipper("xe.HUE", "DN");
  await assignHubStaff("kho.HUE", "DN");
  assert.deepEqual(await seedDrivers(await manifest()), { staff: 0, drivers: 0 });
  const d = await driver("xe.DN");
  assert.deepEqual([d.on_duty, d.auto_accept, d.plate], [false, false, "43C-1"]);
  assert.equal((await driver("xe.HUE")).hub, "DN");
});

test("seedDrivers fails on empty or broken input and writes nothing", async () => {
  const good = await manifest();
  for (const bad of [[], null, [{ userId: "x" }], [...good, { userId: "y", role: "shipper", kind: "truck", hubCode: "MOON" }]]) {
    await assert.rejects(() => seedDrivers(bad as any));
  }
  assert.equal((await rows(`SELECT 1 FROM shippers`)).length, 1);
  const script = path.join(__dirname, "../scripts/seedDrivers.ts");
  for (const input of ["", "[dotenv] hello [", "{}"]) {
    const run = spawnSync(process.execPath, ["-r", "ts-node/register/transpile-only", script], { input, env: process.env, encoding: "utf8" });
    assert.notEqual(run.status, 0, `accepted ${JSON.stringify(input)}`);
  }
});

test("reports hubs whose last mile depends only on real shippers who are off duty", async () => {
  await seedDrivers(await manifest());
  assert.deepEqual(await hubsWithoutShipperOnDuty(), ["DNAI", "HCM-Q7"]);
  await setDuty("real-shipper", true);
  assert.deepEqual(await hubsWithoutShipperOnDuty(), ["DNAI"]);
});

test("a parcel crosses several hubs to the buyer with REQUIRE_CARRIER=true", async () => {
  process.env.REQUIRE_CARRIER = "true";
  await seedDrivers(await manifest());
  await rows(`UPDATE shippers SET on_duty = false WHERE user_id = 'real-shipper'`);
  let clock = Date.parse("2026-12-16T10:00:00Z");
  setNow(() => new Date(clock));
  await makeParcel("o1");
  const staffAt = async (seq: number, end: "from" | "to") =>
    (await rows(`SELECT hs.user_id FROM shipment_legs l JOIN hub_staff hs ON hs.hub_id = l.${end}_hub_id WHERE l.seq = ${seq}`))[0].user_id;
  const dispatchFrom = async (staff: string) => {
    const d = await createDispatch(staff, ["o1"]);
    assert.ok(await openOffer(d.id));
    clock += 10_000;
    await tickDispatches();
    assert.deepEqual((await handOver(staff, d.id)).done, ["o1"]);
  };
  const path_: string[] = [];
  for (let i = 0; i < 15; i++) {
    const [s] = await rows(`SELECT * FROM shipments WHERE order_id = 'o1'`);
    path_.push(s.status);
    if (s.status === "delivered") break;
    if (s.status === "created") await dispatchFrom(await staffAt(1, "to"));
    else if (s.status === "at_hub") {
      const staff = await staffAt(s.current_leg_seq + 1, "from");
      const [next] = await rows(`SELECT mode FROM shipment_legs WHERE seq = ${s.current_leg_seq + 1}`);
      if (next.mode === "air") await scan({ orderId: "o1", type: "departed_hub", actorId: staff });
      else await dispatchFrom(staff);
    } else if (s.status === "out_for_delivery") await completeDelivery("o1", s.shipper_id, "delivered");
    else await scan({ orderId: "o1", type: "arrived_hub", actorId: await staffAt(s.current_leg_seq, "to") });
  }
  assert.equal(path_.at(-1), "delivered", path_.join(" → "));
  assert.equal((await rows(`SELECT 1 FROM shipment_legs WHERE mode <> 'air' AND carrier_id IS NULL`)).length, 0);
});
