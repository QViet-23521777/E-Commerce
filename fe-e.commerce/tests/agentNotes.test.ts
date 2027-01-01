import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agentNoteText, isHistory, lateHint, loadSituation, noteCards, ableFor, outcomeText, restingFor, sentNotice } from "../lib/agentNotes.ts";
import type { AgentNote, DriverCard } from "../lib/dispatch";
import type { HubShipment } from "../lib/tracking";

const load = (lang: string) => JSON.parse(readFileSync(new URL(`../messages/${lang}.json`, import.meta.url), "utf8"));
const lookup = (json: unknown, key: string) =>
  key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], json);

const note = (kind: string, data: AgentNote["data"] = {}): AgentNote =>
  ({ id: "n", kind, dispatchId: null, data, detail: null, createdAt: "2026-12-25T00:00:00Z" }) as AgentNote;

const cases: AgentNote[] = [
  note("retried", { count: 12 }),
  note("asked_driver", { driverCode: "XT-908" }),
  note("needs_more", { needKind: "truck", minFree: 12 }),
  note("needs_more", { needKind: "shipper", minFree: 3 }),
  note("needs_more", {}),
  note("advice"),
  note("auto_sent", { count: 3 }),
  note("grouped", { count: 5 }),
  note("borrowing", { count: 4 }),
  note("lent", { count: 4, driverCode: "SP-1", hubCode: "HCM-Q7" }),
  note("late", { count: 2 }),
  note("forecast", { lacks: "shipper", toBuyer: 4, onward: 1, pickup: 0 }),
  note("forecast", { lacks: "driver", toBuyer: 1, onward: 5, pickup: 2 }),
  note("something_new"),
];

test("every assistant note has its text in both languages, with the values it fills in", () => {
  for (const lang of ["vi", "en"]) {
    const messages = load(lang);
    for (const n of cases) {
      const { key, values } = agentNoteText(n);
      const text = lookup(messages, key);
      assert.equal(typeof text, "string", `${lang} ${key}`);
      for (const [, name] of (text as string).matchAll(/\{(\w+)[,}]/g)) {
        assert.ok(name in values, `${lang} ${key} needs {${name}}`);
      }
    }
  }
});

test("the shipper banner and the hub panel texts exist in both languages", () => {
  for (const lang of ["vi", "en"]) {
    for (const k of ["title", "intro", "loadTitle", "loadTitleMany", "askButton", "askButtonHint", "inviteButton", "inviteHint", "retryButton", "retryHint", "pickButton", "pickHint", "details", "reason", "showParcels", "logButton", "more", "fewer", "ask", "askCount", "turnOn", "askHint", "noShipper", "noShipperHint", "forecast.toBuyer", "forecast.onward", "forecast.pickup", "forecast.expected", "forecast.nobody", "lateHint.failed", "lateHint.failedOften"]) {
      assert.equal(typeof lookup(load(lang), `dispatch.agent.${k}`), "string", `${lang} ${k}`);
    }
  }
});

test("a note names the driver code and the numbers the assistant sent", () => {
  assert.deepEqual(agentNoteText(note("asked_driver", { driverCode: "SP-931" })).values, { code: "SP-931" });
  assert.deepEqual(agentNoteText(note("needs_more", { needKind: "truck", minFree: 12 })), {
    key: "dispatch.agent.needsTruck",
    values: { minFree: 12 },
  });
});

test("loads sent out automatically are history and say how they stand", () => {
  assert.deepEqual(cases.filter(isHistory).map((n) => n.kind), ["auto_sent", "grouped"]);
  assert.equal(outcomeText(note("auto_sent")), null, "an older server sends no outcome");
  for (const status of ["offering", "waiting", "accepted", "cancelled"] as const) {
    const text = outcomeText({ ...note("auto_sent"), outcome: { status, driverCode: "SP-1" } })!;
    for (const lang of ["vi", "en"]) assert.equal(typeof lookup(load(lang), text.key), "string", `${lang} ${text.key}`);
    assert.deepEqual(text.values, status === "accepted" ? { code: "SP-1" } : {});
  }
});

const parcel = (o: Partial<HubShipment> = {}): HubShipment =>
  ({ orderId: "o1", status: "at_hub", nextActions: [], nextLeg: { from: "a", to: "b", mode: "last_mile" }, carrier: null, transport: null, dispatch: null, dispatchable: false, ...o }) as HubShipment;
const dispatchOf = (id: string, status: string) => ({ id, status, orderIds: ["o1"] }) as HubShipment["dispatch"];

test("notes about one load make one card, gone once someone took it", () => {
  const notes = [
    { ...note("advice"), id: "3", dispatchId: "d1" },
    { ...note("needs_more"), id: "2", dispatchId: "d1" },
    { ...note("late", { orderIds: ["o2"] }), id: "1" },
    { ...note("auto_sent"), id: "0", dispatchId: "d1" },
  ];
  const parcels = [parcel({ dispatch: dispatchOf("d1", "waiting") }), parcel({ orderId: "o2" })];
  const cards = noteCards(notes, parcels);
  assert.deepEqual(cards.map((c) => [c.kind, c.notes.length, c.parcels.map((p) => p.orderId)]), [["load", 2, ["o1"]], ["late", 1, ["o2"]]]);
  assert.deepEqual(noteCards(notes, [parcel({ dispatch: dispatchOf("d1", "accepted") })]), []);
});

const driver = (code: string, o: Partial<DriverCard> = {}) => ({ code, kind: "shipper", onDuty: false, capacity: 30, held: 0, ...o }) as DriverCard;

test("a load still looking for a driver has a card before the assistant writes about it", () => {
  // The hub invited someone in place of d1: d2 is new and has no notes yet.
  const notes = [{ ...note("advice"), id: "1", dispatchId: "d1" }, { ...note("auto_sent"), id: "2", dispatchId: "d2" }];
  for (const status of ["offering", "waiting"]) {
    const cards = noteCards(notes, [parcel({ dispatch: dispatchOf("d2", status) }), parcel({ orderId: "o2", dispatch: dispatchOf("d2", status) })]);
    assert.deepEqual(cards.map((c) => [c.id, c.kind, c.notes.length, c.parcels.length]), [["d2", "load", 0, 2]], status);
  }
  assert.deepEqual(noteCards(notes, [parcel({ dispatch: dispatchOf("d2", "accepted") })]), []);
});

test("the hub is told when nobody was free to ask", () => {
  assert.equal(sentNotice({ status: "offering" }, "hub.sent"), "hub.sent");
  assert.equal(sentNotice({ status: "waiting" }, "hub.sent"), "hub.nobodyFree");
  for (const lang of ["vi", "en"]) assert.equal(typeof lookup(load(lang), "hub.nobodyFree"), "string", lang);
});

test("only drivers who could carry it are suggested, those on duty apart from those off", () => {
  const all = [driver("on", { onDuty: true }), driver("truck", { kind: "truck" }), driver("full", { held: 30 }), driver("ok")];
  const codes = (p: HubShipment) => {
    const { onDuty, offDuty } = ableFor([p], all);
    return [onDuty.map((d) => d.code), offDuty.map((d) => d.code)];
  };
  assert.deepEqual(codes(parcel()), [["on"], ["ok"]]);
  const between = parcel({ nextLeg: { from: "a", to: "b", mode: "road" } });
  assert.deepEqual(codes(between), [["on"], ["truck", "ok"]]);
});

test("the reason a load has no driver follows how things stand now", () => {
  const waiting = [parcel({ dispatch: dispatchOf("d", "waiting") })];
  const on = driver("SP-1", { onDuty: true });
  const all = [
    loadSituation([parcel({ dispatch: dispatchOf("d", "offering") })], [on]),
    loadSituation(waiting, [on]),
    loadSituation(waiting, [on, driver("SP-2", { onDuty: true })]),
    loadSituation(waiting, [driver("SP-3")]),
    loadSituation(waiting, [driver("SP-4", { held: 30 })]),
  ];
  assert.deepEqual(all.map((s) => s.key.split(".").pop()), ["asking", "untaken", "untakenMany", "offDuty", "none"]);
  for (const lang of ["vi", "en"]) {
    for (const { key, values } of all) {
      const text = lookup(load(lang), key);
      assert.equal(typeof text, "string", `${lang} ${key}`);
      assert.equal((text as string).includes("{code}"), "code" in values, `${lang} ${key}`);
    }
  }
});

test("every state of a late parcel has its own words in both languages", () => {
  const carrier = { userId: "u", code: "SP-1", plate: null };
  const states = [
    parcel(),
    parcel({ dispatch: dispatchOf("d", "waiting") }),
    parcel({ dispatch: dispatchOf("d", "offering") }),
    parcel({ carrier }),
    parcel({ nextLeg: { from: "a", to: "b", mode: "air" } }),
    parcel({ status: "in_customs" }),
    parcel({ status: "in_transit", carrier }),
    parcel({ status: "in_transit" }),
    parcel({ status: "out_for_delivery", carrier }),
    parcel({ status: "out_for_delivery" }),
  ].map(lateHint);
  assert.equal(new Set(states.map((s) => s.key)).size, states.length);
  for (const lang of ["vi", "en"]) {
    const messages = load(lang);
    for (const { key, values } of states) {
      const text = lookup(messages, key);
      assert.equal(typeof text, "string", `${lang} ${key}`);
      assert.equal((text as string).includes("{code}"), "code" in values, `${lang} ${key}`);
    }
  }
});

test("a forecast is one card without parcels, and names who could start working", () => {
  const forecast = note("forecast", { lacks: "shipper", toBuyer: 4, onward: 1, pickup: 2 });
  assert.deepEqual(noteCards([forecast], []).map((c) => [c.id, c.kind]), [["forecast", "forecast"]]);
  assert.equal(agentNoteText(forecast).key, "dispatch.agent.forecast.shipper");
  const driver = (code: string, o: Partial<DriverCard> = {}) => ({ code, kind: "shipper", capacity: 5, held: 0, onDuty: false, ...o }) as DriverCard;
  const all = [driver("A"), driver("B", { onDuty: true }), driver("C", { held: 5 }), driver("T", { kind: "truck" })];
  assert.deepEqual(restingFor("shipper", all).map((d) => d.code), ["A"]);
  assert.deepEqual(restingFor("driver", all).map((d) => d.code), ["A", "T"]);
});

test("a late parcel that came back from the buyer says how often", () => {
  const s = { status: "at_hub", attempts: 2, carrier: null, dispatch: null, nextLeg: { mode: "last_mile" } } as unknown as HubShipment;
  assert.deepEqual(lateHint(s), { key: "dispatch.agent.lateHint.failed", values: { count: 2 } });
});

test("the hub that lends someone sees it, though the load is not on its list", () => {
  const cards = noteCards([note("lent", { count: 2, driverCode: "SP-1", hubCode: "HCM-Q7" })], []);
  assert.deepEqual(cards.map((c) => [c.kind, c.notes.length]), [["other", 1]]);
});
