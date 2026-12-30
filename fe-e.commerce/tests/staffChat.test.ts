import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isOwn, ownHubFirst, quickKeys, unreadTotal } from "../lib/staffChatView.ts";
import type { ChatThread } from "../lib/staffChat";

const thread = (o: Partial<ChatThread>): ChatThread => ({ id: "t", with: "hub", hubCode: null, title: "", ownDriver: false, unread: 0, last: null, ...o });
const q7 = thread({ id: "q7", hubCode: "HCM-Q7", unread: 2 });
const bd = thread({ id: "bd", hubCode: "BD" });
const peer = thread({ id: "sp", with: "driver", title: "SP-003", unread: 1 });

test("the yellow mark follows the hub the driver belongs to now", () => {
  assert.deepEqual([isOwn(q7, "HCM-Q7"), isOwn(bd, "HCM-Q7")], [true, false]);
  assert.deepEqual([isOwn(q7, "BD"), isOwn(bd, "BD")], [false, true], "after moving");
  assert.equal(isOwn(peer, "BD"), false);
  assert.equal(isOwn(thread({ with: "driver", ownDriver: true }), "BD"), true);
});

test("the present hub comes first, the rest keep their order", () => {
  assert.deepEqual(ownHubFirst([peer, bd, q7], "HCM-Q7").map((t) => t.id), ["q7", "sp", "bd"]);
  assert.equal(unreadTotal([peer, bd, q7]), 3);
});

test("every ready-made line exists in both languages and fits in a message", () => {
  const keys = [...quickKeys("hub", "driver"), ...(["hub", "driver", "buyer"] as const).flatMap((w) => quickKeys("shipper", w))];
  for (const lang of ["vi", "en"]) {
    const { quick } = JSON.parse(readFileSync(new URL(`../messages/${lang}.json`, import.meta.url), "utf8")).dispatch.chat;
    for (const k of keys) assert.ok(quick[k] && quick[k].length <= 500, `${lang} ${k}`);
    assert.deepEqual(Object.keys(quick).sort(), [...keys].sort());
  }
});
