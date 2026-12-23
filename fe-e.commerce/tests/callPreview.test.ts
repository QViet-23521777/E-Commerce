import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { callPreviewKey } from "../lib/callPreview.ts";

test("callPreviewKey: the three fixed sentences", () => {
  assert.deepEqual(callPreviewKey("Cuộc gọi nhỡ"), { key: "call.preview.missed" });
  assert.deepEqual(callPreviewKey("Cuộc gọi bị từ chối"), { key: "call.preview.rejected" });
  assert.deepEqual(callPreviewKey("Cuộc gọi đã huỷ"), { key: "call.preview.cancelled" });
});

test("callPreviewKey: video call in seconds", () => {
  assert.deepEqual(callPreviewKey("Cuộc gọi video · 0 giây"), { key: "call.preview.videoSeconds", values: { count: 0 } });
  assert.deepEqual(callPreviewKey("Cuộc gọi video · 45 giây"), { key: "call.preview.videoSeconds", values: { count: 45 } });
});

test("callPreviewKey: video call in minutes", () => {
  assert.deepEqual(callPreviewKey("Cuộc gọi video · 1 phút"), { key: "call.preview.videoMinutes", values: { count: 1 } });
  assert.deepEqual(callPreviewKey("Cuộc gọi video · 12 phút"), { key: "call.preview.videoMinutes", values: { count: 12 } });
});

test("callPreviewKey: other text is null", () => {
  assert.equal(callPreviewKey("Xin chào"), null);
  assert.equal(callPreviewKey(""), null);
  assert.equal(callPreviewKey("Cuộc gọi đã hủy"), null); // "hủy" is the UI spelling, not the stored one
  assert.equal(callPreviewKey("Cuộc gọi video · 1.5 phút"), null);
  assert.equal(callPreviewKey("Cuộc gọi video · 5 giờ"), null);
  assert.equal(callPreviewKey("toString"), null);
});

test("callPreviewKey: every key it can return exists in vi.json and en.json", () => {
  const samples = [
    "Cuộc gọi nhỡ",
    "Cuộc gọi bị từ chối",
    "Cuộc gọi đã huỷ",
    "Cuộc gọi video · 5 giây",
    "Cuộc gọi video · 3 phút",
  ];
  for (const lang of ["vi", "en"]) {
    const json = JSON.parse(readFileSync(new URL(`../messages/${lang}.json`, import.meta.url), "utf8"));
    for (const text of samples) {
      const hit = callPreviewKey(text);
      assert.ok(hit, text);
      const value = hit.key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], json);
      assert.equal(typeof value, "string", `${lang}: ${hit.key}`);
    }
  }
});
