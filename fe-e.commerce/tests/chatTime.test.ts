import { test } from "node:test";
import assert from "node:assert/strict";
import { chatTimeLabelFor } from "../lib/chatTime.ts";

const fmt = { time: (v: string) => `T(${v})`, date: (v: string) => `D(${v})` };
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(12, 0, 0, 0);
  return d.toISOString();
};

test("chatTimeLabelFor: today shows the formatted time", () => {
  const iso = new Date().toISOString();
  assert.deepEqual(chatTimeLabelFor(iso, fmt), { text: `T(${iso})` });
});

test("chatTimeLabelFor: yesterday returns the translation key", () => {
  assert.deepEqual(chatTimeLabelFor(daysAgo(1), fmt), { key: "chat.yesterday" });
});

test("chatTimeLabelFor: older dates show the formatted date", () => {
  const iso = daysAgo(5);
  assert.deepEqual(chatTimeLabelFor(iso, fmt), { text: `D(${iso})` });
});

test("chatTimeLabelFor: empty or invalid input gives empty text", () => {
  assert.deepEqual(chatTimeLabelFor("", fmt), { text: "" });
  assert.deepEqual(chatTimeLabelFor("nope", fmt), { text: "" });
});
