import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { labelKey } from "../lib/trackingLabels.ts";

function load(lang: string): { tracking: { event: Record<string, string>; status: Record<string, string> } } {
  return JSON.parse(readFileSync(new URL(`../messages/${lang}.json`, import.meta.url), "utf8"));
}

const EVENTS = ["picked_up", "arrived_hub", "departed_hub", "out_for_delivery", "delivered", "failed_attempt", "customs_cleared"];
const STATUSES = ["created", "picked_up", "in_transit", "at_hub", "in_customs", "out_for_delivery", "delivered", "cancelled"];

test("known codes give the full key path", () => {
  assert.equal(labelKey("event", "arrived_hub"), "tracking.event.arrived_hub");
  assert.equal(labelKey("status", "in_customs"), "tracking.status.in_customs");
});

test("unknown codes give null so the caller shows the raw code", () => {
  assert.equal(labelKey("event", "teleported"), null);
  assert.equal(labelKey("status", "created_x"), null);
  assert.equal(labelKey("event", "constructor"), null);
  assert.equal(labelKey("status", "created"), "tracking.status.created");
  assert.equal(labelKey("event", "created"), null);
});

test("every known code has a message in both languages", () => {
  for (const lang of ["vi", "en"]) {
    const m = load(lang).tracking;
    for (const c of EVENTS) assert.ok(m.event[c], `${lang} tracking.event.${c}`);
    for (const c of STATUSES) assert.ok(m.status[c], `${lang} tracking.status.${c}`);
  }
});
