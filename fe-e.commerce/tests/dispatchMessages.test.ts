import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gpsNoticeKey, GPS_RETRY_KEY } from "../lib/gpsNotice.ts";
import { hubTypeKey, placeKey } from "../lib/placeLabel.ts";
import { logDesc, stateLabelKey, taskDescs } from "../lib/dispatchView.ts";

const load = (lang: string) => JSON.parse(readFileSync(new URL(`../messages/${lang}.json`, import.meta.url), "utf8"));
const messages = { vi: load("vi"), en: load("en") };
const lookup = (json: unknown, key: string) =>
  key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], json);

const logTypes: [string, string | null, Record<string, unknown>][] = [
  ["offer_sent", "a", { count: 1 }], ["offer_sent", "a", {}],
  ["offer_accepted", "a", { count: 1 }], ["offer_accepted", "a", {}],
  ["offer_declined", "a", {}], ["offer_declined", "a", { reason: "many", value: 3 }], ["offer_declined", "a", { reason: "far" }], ["offer_declined", "a", { reason: "later", value: 30 }],
  ["offer_declined", "a", { reason: "direction", area: "N" }], ["offer_declined", "a", { reason: "off" }], ["offer_declined", "a", { reason: "other" }], ["offer_expired", "a", {}],
  ["dispatch_waiting", "a", { count: 1 }], ["dispatch_waiting", "a", {}],
  ["dispatch_cancelled", "a", {}], ["parcel_released", "a", {}],
  ["handed_over", "a", { count: 1 }], ["handed_over", "a", { orderId: "x" }],
  ["handed_over", null, { count: 1 }], ["handed_over", null, { orderId: "x" }],
  ["arrived", "a", { orderId: "x", reported: true }], ["arrived", "a", { count: 1, reported: true }],
  ["arrived", "a", { orderId: "x" }], ["arrived", "a", { count: 1 }],
  ["delivered", "a", {}], ["failed", "a", {}], ["duty_on", "a", {}], ["duty_off", "a", {}],
  ["profile_changed", "a", {}], ["driver_assigned", "a", {}], ["driver_removed", "a", {}],
  ["request_created", "a", {}], ["request_approved", "a", {}], ["request_rejected", "a", {}],
  ["transport_noted", "a", {}], ["weird", "a", {}],
];

const keys = new Set<string>([
  "dispatch.log.someone",
  "dispatch.log.empty",
  "dispatch.bulk.failed",
  "dispatch.kind.truck",
  "dispatch.field.profile",
  GPS_RETRY_KEY,
  "tracking.note.simulated",
]);
for (const f of ["code", "plate", "vehicleType", "kind", "capacity"]) keys.add(`dispatch.field.${f}`);
for (const [type, driverCode, data] of logTypes) keys.add(logDesc({ type, driverCode, data }).key);
for (const s of ["off", "free", "busy"] as const) keys.add(stateLabelKey(s));
for (const handedOver of [true, false]) keys.add(taskDescs([{ from: "a", to: "b", count: 1, handedOver }])[0].key);
for (const status of [409, 403, 503, 422]) keys.add(gpsNoticeKey(status)!.key);
for (const s of ["Người bán", "Người nhận", "Mô phỏng"]) keys.add(placeKey(s)!);
for (const h of ["pickup", "sorting", "delivery", "customs"]) keys.add(hubTypeKey(h)!);

test("every key the dispatch helpers can return exists in vi.json and en.json", () => {
  assert.ok(keys.size > 40);
  for (const lang of ["vi", "en"] as const)
    for (const key of keys) assert.equal(typeof lookup(messages[lang], key), "string", `${lang}: ${key}`);
});

test("an English sentence with {count uses plural", () => {
  const walk = (o: unknown, path: string) => {
    if (typeof o === "string") {
      if (o.includes("{count")) assert.match(o, /plural,/, path);
    } else if (o && typeof o === "object")
      for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`);
  };
  walk(messages.en.dispatch, "dispatch");
});

const leaves = (o: unknown, path = ""): string[] =>
  o && typeof o === "object"
    ? Object.entries(o).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k))
    : [path];

test("dispatch, staff, hub and shipper have the same keys in vi and en", () => {
  for (const group of ["dispatch", "staff", "hub", "shipper"]) {
    const vi = leaves(messages.vi[group] ?? {}).sort();
    const en = leaves(messages.en[group] ?? {}).sort();
    assert.deepEqual(vi, en, group);
  }
});
