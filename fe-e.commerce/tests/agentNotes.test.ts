import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agentNoteText, isHistory, outcomeText } from "../lib/agentNotes.ts";
import type { AgentNote } from "../lib/dispatch";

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
  note("late", { count: 2 }),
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
    for (const k of ["title", "intro", "why", "more", "fewer", "ask", "askCount", "turnOn", "askHint"]) {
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
