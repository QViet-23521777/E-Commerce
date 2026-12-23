import { test } from "node:test";
import assert from "node:assert/strict";
import { chatTimeLabelFor } from "../lib/chatTime.ts";

const fmt = { time: (v: string) => `T(${v})`, date: (v: string) => `D(${v})` };
// 10:00 on 2025-06-15 in Asia/Ho_Chi_Minh (UTC+7).
const NOW = new Date("2025-06-15T03:00:00Z");

test("chatTimeLabelFor: today shows the formatted time", () => {
  const iso = "2025-06-15T01:00:00Z";
  assert.deepEqual(chatTimeLabelFor(iso, fmt, NOW), { text: `T(${iso})` });
});

test("chatTimeLabelFor: yesterday returns the translation key", () => {
  assert.deepEqual(chatTimeLabelFor("2025-06-14T05:00:00Z", fmt, NOW), { key: "chat.yesterday" });
});

test("chatTimeLabelFor: older dates show the formatted date", () => {
  const iso = "2025-06-10T05:00:00Z";
  assert.deepEqual(chatTimeLabelFor(iso, fmt, NOW), { text: `D(${iso})` });
});

test("chatTimeLabelFor: today and yesterday follow Vietnam time, not the browser's zone", () => {
  // 18:30 UTC on the 14th is 01:30 on the 15th in Vietnam: today, whatever zone runs the test.
  const lateUtc = "2025-06-14T18:30:00Z";
  assert.deepEqual(chatTimeLabelFor(lateUtc, fmt, NOW), { text: `T(${lateUtc})` });
  // 16:30 UTC on the 14th is 23:30 on the 14th in Vietnam: yesterday.
  assert.deepEqual(chatTimeLabelFor("2025-06-14T16:30:00Z", fmt, NOW), { key: "chat.yesterday" });
  // 16:30 UTC on the 13th is 23:30 on the 13th in Vietnam: two days ago.
  const older = "2025-06-13T16:30:00Z";
  assert.deepEqual(chatTimeLabelFor(older, fmt, NOW), { text: `D(${older})` });
});

test("chatTimeLabelFor: empty or invalid input gives empty text", () => {
  assert.deepEqual(chatTimeLabelFor("", fmt), { text: "" });
  assert.deepEqual(chatTimeLabelFor("nope", fmt), { text: "" });
});
