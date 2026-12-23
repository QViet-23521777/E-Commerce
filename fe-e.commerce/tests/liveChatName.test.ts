import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { liveChatNameDesc } from "../lib/liveChatName.ts";

const load = (f: string) => JSON.parse(readFileSync(new URL(`../messages/${f}.json`, import.meta.url), "utf8"));

test("liveChatNameDesc: seller name", () => {
  assert.deepEqual(liveChatNameDesc("Shop"), { key: "chat.shopName" });
});

test("liveChatNameDesc: guest name keeps the id", () => {
  assert.deepEqual(liveChatNameDesc("Khách hàng 1a2B"), { key: "chat.guestName", values: { id: "1a2B" } });
});

test("liveChatNameDesc: keys exist in both languages under live", () => {
  for (const lang of ["vi", "en"]) {
    const live = load(lang).live;
    for (const n of ["Shop", "Khách hàng 1a2b"]) {
      const d = liveChatNameDesc(n)!;
      const v = d.key.split(".").reduce((o: any, k) => o?.[k], live);
      assert.equal(typeof v, "string", `${lang} live.${d.key}`);
    }
  }
});

test("liveChatNameDesc: anything else is not translated", () => {
  assert.equal(liveChatNameDesc("Khách hàng "), null);
  assert.equal(liveChatNameDesc("Nguyễn An"), null);
  assert.equal(liveChatNameDesc("Khách hàng 1a2b3"), null);
});
