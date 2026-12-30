import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buyersOf, chatRows, isOwn, quickKeys, unreadTotal } from "../lib/staffChatView.ts";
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

const Q7 = { code: "HCM-Q7", name: "Kho Quận 7" };
const HUBS = [Q7, { code: "BD", name: "Kho Bình Dương" }, { code: "DN", name: "Kho Đà Nẵng" }];
const keys = (rows: { key: string }[]) => rows.map((r) => r.key);

test("a driver sees the present hub on top, then what was said, then whom else to write to", () => {
  const buyers = [{ orderId: "o1", name: "Nguyễn An", address: null }];
  const some = chatRows("shipper", Q7, [peer, bd, q7], HUBS, buyers);
  assert.deepEqual(keys(some.talks), ["q7", "sp", "bd"]);
  assert.deepEqual(keys(some.others), ["order:o1", "hub:DN"]);
  assert.equal(unreadTotal([peer, bd, q7]), 3);
  assert.deepEqual(keys(chatRows("shipper", Q7, [], HUBS, []).talks), ["hub:HCM-Q7"], "even before the first message");
});

test("a search needs no accents, and a whole code reaches a driver nobody here knows", () => {
  const find = (q: string) => chatRows("shipper", Q7, [peer, q7], HUBS, [{ orderId: "o1", name: "Nguyễn An", address: null }], q);
  assert.deepEqual(keys(find("da nang").others), ["hub:DN"]);
  assert.deepEqual(keys(find("nguyen").others), ["order:o1"]);
  assert.deepEqual(keys(find("sp-003").talks), ["sp"], "already talked to");
  assert.deepEqual(find("sp-003").others, []);
  assert.deepEqual(find("sp009").others.map((r) => r.open), [{ driverCode: "SP-009" }]);
  assert.deepEqual(find("zzz"), { talks: [], others: [] });
});

test("a hub sees its own drivers by name, and no hub or buyer to start with", () => {
  const people = [{ driverCode: "SP-003", name: "Tài xế Ba" }, { driverCode: "SP-004", name: null }];
  const r = chatRows("hub", Q7, [peer], [], people);
  assert.deepEqual(r.talks.map((x) => [x.name, x.ref]), [["Tài xế Ba", "SP-003"]]);
  assert.deepEqual(keys(r.others), ["driver:SP-004"]);
});

test("a buyer is listed once, by name when known, and only for parcels going to them", () => {
  const parcels = [{ orderId: "o1", legKind: "last_mile" as const, address: "Q7" }, { orderId: "o2", legKind: "last_mile" as const, address: "Q7" }, { orderId: "o3", legKind: "line_haul" as never, address: null }];
  assert.deepEqual(buyersOf([{ orderId: "o1", recipientName: "An", destAddress: "Q1" }], parcels), [{ orderId: "o1", name: "An", address: "Q1" }, { orderId: "o2", name: null, address: "Q7" }]);
});

test("every ready-made line exists in both languages and fits in a message", () => {
  const keys = [...quickKeys("hub", "driver"), ...(["hub", "driver", "buyer"] as const).flatMap((w) => quickKeys("shipper", w))];
  for (const lang of ["vi", "en"]) {
    const { quick } = JSON.parse(readFileSync(new URL(`../messages/${lang}.json`, import.meta.url), "utf8")).dispatch.chat;
    for (const k of keys) assert.ok(quick[k] && quick[k].length <= 500, `${lang} ${k}`);
    assert.deepEqual(Object.keys(quick).sort(), [...keys].sort());
  }
});
