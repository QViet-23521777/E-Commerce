import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { Candidate, PastOffer, driverState, pickNext } from "../dispatch/rules";
import { getDb } from "../db/client";
import { seedHubs } from "../db/seed";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

const c = (over: Partial<Candidate>): Candidate => ({
  userId: "u",
  ownHub: true,
  kind: "shipper",
  onDuty: true,
  held: 0,
  loadBase: 0,
  capacity: 30,
  headingThere: false,
  distanceKm: null,
  lastOfferedAt: null,
  hasOpenOffer: false,
  past: [],
  ...over,
});
const cfg = { maxBusy: 10, freeRatio: 0.1 };
const transfer = { legKind: "transfer" as const, size: 1, firstDriverId: null };
const lastMile = { legKind: "last_mile" as const, size: 1, firstDriverId: null };
const past = (status: PastOffer["status"], wasBusy = false): PastOffer => ({ status, wasBusy });
const busy = { held: 3, loadBase: 3 };

before(async () => {
  await setupTestDb();
  await resetTables("hub_links", "hubs");
  await seedHubs(getDb());
});
after(teardownTestDb);

test("free at 10% or less of the last load, and only when nothing is left for small loads", () => {
  const s = (held: number, loadBase: number, onDuty = true) => driverState({ onDuty, held, loadBase });
  assert.deepEqual([s(0, 0), s(2, 20), s(3, 20), s(1, 5), s(1, 10)], ["free", "free", "busy", "busy", "free"]);
  assert.deepEqual([s(0, 0, false), s(1, 20, false)], ["off", "busy"]);
});

test("free people first, nearest first; a missing position sorts last", () => {
  const list = [
    c({ userId: "busy", ...busy, distanceKm: 0.1 }),
    c({ userId: "noGps" }),
    c({ userId: "far", distanceKm: 9 }),
    c({ userId: "near", distanceKm: 1 }),
  ];
  assert.deepEqual(pickNext(transfer, list, cfg), { userId: "near", wasBusy: false });
  assert.equal(pickNext(transfer, list.slice(0, 2), cfg)!.userId, "noGps");
  assert.deepEqual(pickNext(transfer, list.slice(0, 1), cfg), { userId: "busy", wasBusy: true });
});

test("the hub's own pick goes first even when busy, but only once", () => {
  const free = c({ userId: "free", distanceKm: 0 });
  const d = { ...transfer, firstDriverId: "picked" };
  assert.deepEqual(pickNext(d, [free, c({ userId: "picked", ...busy })], cfg), { userId: "picked", wasBusy: true });
  const asked = c({ userId: "picked", ...busy, past: [past("declined", true)] });
  assert.equal(pickNext(d, [free, asked], cfg)!.userId, "free");
});

test("never a truck or another hub's driver on the last mile", () => {
  const list = [c({ userId: "truck", kind: "truck" }), c({ userId: "other", ownHub: false, headingThere: true })];
  assert.equal(pickNext(lastMile, list, cfg), null);
  assert.equal(pickNext({ ...lastMile, firstDriverId: "truck" }, list, cfg), null);
});

test("another hub's driver only when heading there, counted as busy", () => {
  const other = c({ userId: "other", ownHub: false, held: 1, loadBase: 20, distanceKm: 0 });
  assert.equal(pickNext(transfer, [other], cfg), null);
  assert.deepEqual(pickNext(transfer, [{ ...other, headingThere: true }], cfg), { userId: "other", wasBusy: true });
  const mine = c({ userId: "mine", distanceKm: 50 });
  assert.equal(pickNext(transfer, [{ ...other, headingThere: true }, mine], cfg)!.userId, "mine");
});

test("skips people without room for the whole dispatch, off duty, or holding another open offer", () => {
  const list = [
    c({ userId: "full", held: 1, loadBase: 20, capacity: 10 }),
    c({ userId: "off", onDuty: false }),
    c({ userId: "asked", hasOpenOffer: true }),
  ];
  assert.equal(pickNext({ ...transfer, size: 10 }, list, cfg), null);
  assert.equal(pickNext({ ...transfer, size: 9 }, list, cfg)!.userId, "full");
});

test("a decline is final; a timeout while busy earns one more offer once free", () => {
  const pick = (o: Partial<Candidate>) => pickNext(transfer, [c(o)], cfg);
  assert.equal(pick({ past: [past("declined")] }), null);
  assert.equal(pick({ ...busy, past: [past("expired", true)] }), null);
  assert.deepEqual(pick({ past: [past("expired", true)] }), { userId: "u", wasBusy: false });
  assert.equal(pick({ past: [past("expired", true), past("expired")] }), null);
  assert.equal(pick({ past: [past("expired")] }), null);
  assert.equal(pick({ past: [past("cancelled")] })!.userId, "u");
});

test("stops at 10 busy offers but still picks a free person", () => {
  const asked = Array.from({ length: 10 }, (_, i) => c({ userId: `b${i}`, ...busy, past: [past("expired", true)] }));
  const eleventh = c({ userId: "b10", ...busy, distanceKm: 0 });
  assert.equal(pickNext(transfer, [...asked, eleventh], cfg), null);
  assert.equal(pickNext(transfer, [...asked.slice(1), eleventh], cfg)!.userId, "b10");
  assert.equal(pickNext(transfer, [...asked, eleventh, c({ userId: "free" })], cfg)!.userId, "free");
});

test("equal distance: least recently offered first, then userId", () => {
  const at = (userId: string, t: string | null) => c({ userId, distanceKm: 1, lastOfferedAt: t ? new Date(t) : null });
  const a = at("a", "2026-12-16T10:00:00Z");
  const b = at("b", "2026-12-16T09:00:00Z");
  assert.equal(pickNext(transfer, [a, b], cfg)!.userId, "b");
  assert.equal(pickNext(transfer, [a, b, at("z", null)], cfg)!.userId, "z");
  assert.equal(pickNext(transfer, [at("y", null), at("x", null)], cfg)!.userId, "x");
});

test("a parcel already out for delivery keeps its shipper as carrier", async () => {
  await resetTables("shipments");
  const db = getDb();
  await db.execute(sql`INSERT INTO shipments (order_id, status, current_leg_seq, shipper_id)
    VALUES ('old1', 'out_for_delivery', 2, 'ship1'), ('old2', 'at_hub', 1, 'ship1')`);
  await db.execute(sql`INSERT INTO shipment_legs (shipment_id, seq, mode, planned_min)
    SELECT id, n, 'road', 1 FROM shipments, generate_series(1, 2) n`);
  const dir = path.join(__dirname, "../db/migrations");
  const file = fs.readdirSync(dir).find((f) => f.startsWith("0003_"))!;
  const update = fs.readFileSync(path.join(dir, file), "utf8").split("--> statement-breakpoint").at(-1)!;
  assert.match(update, /UPDATE "shipment_legs"/);
  await db.execute(sql.raw(update));
  await db.execute(sql.raw(update));
  const { rows } = await db.execute(sql`SELECT s.order_id, l.seq FROM shipment_legs l
    JOIN shipments s ON s.id = l.shipment_id WHERE l.carrier_id = 'ship1'`);
  assert.deepEqual(rows, [{ order_id: "old1", seq: 2 }]);
});

test("a lent shipper with nothing to do gets the full time, but only after the hub's own", () => {
  const d = { legKind: "last_mile" as const, size: 1, firstDriverId: null };
  const own = c({ userId: "own", distanceKm: 9 });
  const lent = c({ userId: "lent", ownHub: false, lent: true, distanceKm: 1 });
  assert.deepEqual(pickNext(d, [lent, own], cfg), { userId: "own", wasBusy: false });
  assert.deepEqual(pickNext(d, [lent], cfg), { userId: "lent", wasBusy: false });
});
