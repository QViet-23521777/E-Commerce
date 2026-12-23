import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDate, formatNumber, formatTime, formatVND } from "../lib/formatCore.ts";

test("formatVND defaults to vi-VN grouping with the dong sign", () => {
  const s = formatVND(1500000);
  assert.ok(s.includes("1.500.000"), s);
  assert.ok(s.includes("₫"), s);
});

test("formatVND in en-US groups with commas and keeps the dong sign", () => {
  const s = formatVND(1500000, "en-US");
  assert.ok(s.includes("1,500,000"), s);
  assert.ok(s.includes("₫"), s);
});

test("formatNumber groups digits per locale", () => {
  assert.equal(formatNumber(12345, "en-US"), "12,345");
  assert.equal(formatNumber(12345, "vi-VN"), "12.345");
});

test("formatNumber takes fraction digit options", () => {
  const oneDecimal = { minFractionDigits: 1, maxFractionDigits: 1 };
  assert.equal(formatNumber(4, "en-US", oneDecimal), "4.0");
  assert.equal(formatNumber(4.56, "en-US", oneDecimal), "4.6");
  assert.equal(formatNumber(4.5, "vi-VN", oneDecimal), "4,5");
  assert.equal(formatNumber(4.25, "en-US", { maxFractionDigits: 1 }), "4.3");
});

test("formatDate in en-US shows an English date", () => {
  const s = formatDate("2026-12-23T01:00:00Z", "en-US");
  assert.ok(s.includes("Dec") || s.includes("12/23/2026"), s);
});

test("formatTime uses the Asia/Ho_Chi_Minh time zone", () => {
  const s = formatTime("2026-12-23T01:00:00Z", "vi-VN");
  assert.ok(s.includes("08:00"), s);
});
