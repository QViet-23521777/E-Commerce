import { test } from "node:test";
import assert from "node:assert/strict";
import {
  type LiveRoomState,
  type LiveMessage,
  appendChat,
  canSend,
  liveReducer,
  viewersLabel,
  shouldReviveGuestSocket,
  shouldRecycleSocket,
  CHAT_INTERVAL_MS,
  initialLiveState,
} from "../lib/liveState.ts";

const msg = (id: string, text = id): LiveMessage => ({
  id,
  sessionId: "s1",
  userId: "u1",
  userName: "Khách hàng 0001",
  text,
  at: "2026-12-13T10:00:00.000Z",
});
const PRODUCT = { productId: "p1", inventoryId: "i1", sellerId: "sl", name: "Áo", price: 100000, image: "a.jpg" };

test("appendChat appends and dedupes by id", () => {
  const a = appendChat([], msg("1"));
  assert.deepEqual(a.map((m) => m.id), ["1"]);
  assert.equal(appendChat(a, msg("1", "again")), a);
  assert.deepEqual(appendChat(a, msg("2")).map((m) => m.id), ["1", "2"]);
});

test("appendChat keeps only the newest max messages", () => {
  let list: LiveMessage[] = [];
  for (let i = 0; i < 5; i++) list = appendChat(list, msg(String(i)), 3);
  assert.deepEqual(list.map((m) => m.id), ["2", "3", "4"]);
});

test("appendChat default max is 200", () => {
  let list: LiveMessage[] = [];
  for (let i = 0; i < 205; i++) list = appendChat(list, msg(String(i)));
  assert.equal(list.length, 200);
  assert.equal(list[0].id, "5");
});

test("viewersLabel formats the count", () => {
  assert.equal(viewersLabel(0), "Đang xem: 0");
  assert.equal(viewersLabel(12), "Đang xem: 12");
  assert.equal(viewersLabel(-3), "Đang xem: 0");
});

test("canSend enforces one message per interval", () => {
  assert.equal(CHAT_INTERVAL_MS, 2000);
  assert.equal(canSend(0, 5000), true);
  assert.equal(canSend(5000, 6999), false);
  assert.equal(canSend(5000, 7000), true);
});

test("initial state", () => {
  assert.deepEqual(initialLiveState, {
    status: "live",
    pinned: null,
    voucher: null,
    viewers: 0,
    messages: [],
  });
});

test("history merges with existing messages, deduped, oldest first", () => {
  const s: LiveRoomState = { ...initialLiveState, messages: [msg("2"), msg("3")] };
  const next = liveReducer(s, { type: "history", messages: [msg("1"), msg("2")] });
  assert.deepEqual(next.messages.map((m) => m.id), ["1", "2", "3"]);
});

test("history + chat with the same id yields one entry", () => {
  const a = liveReducer(initialLiveState, { type: "chat", message: msg("1") });
  const b = liveReducer(a, { type: "history", messages: [msg("1")] });
  assert.equal(b.messages.length, 1);
  const c = liveReducer(initialLiveState, { type: "history", messages: [msg("1")] });
  assert.equal(liveReducer(c, { type: "chat", message: msg("1") }).messages.length, 1);
});

test("viewers, pinned, voucher set their fields", () => {
  assert.equal(liveReducer(initialLiveState, { type: "viewers", count: 7 }).viewers, 7);
  const p = liveReducer(initialLiveState, { type: "pinned", product: PRODUCT });
  assert.deepEqual(p.pinned, PRODUCT);
  assert.equal(liveReducer(p, { type: "pinned", product: null }).pinned, null);
  assert.equal(liveReducer(initialLiveState, { type: "voucher", code: "LIVE1" }).voucher, "LIVE1");
});

test("ended sets status ended and keeps the rest", () => {
  const s = liveReducer({ ...initialLiveState, viewers: 4 }, { type: "ended" });
  assert.equal(s.status, "ended");
  assert.equal(s.viewers, 4);
});

test("shouldReviveGuestSocket: only after a client close while signed out", () => {
  assert.equal(shouldReviveGuestSocket("io client disconnect", false), true);
  assert.equal(shouldReviveGuestSocket("io client disconnect", true), false);
  assert.equal(shouldReviveGuestSocket("transport close", false), false);
  assert.equal(shouldReviveGuestSocket("io server disconnect", false), false);
});

test("shouldRecycleSocket: only when a user is set and the socket is already connected", () => {
  assert.equal(shouldRecycleSocket("u1", true), true);
  assert.equal(shouldRecycleSocket("u1", false), false);
  assert.equal(shouldRecycleSocket(null, true), false);
});

test("serverError 'đã kết thúc' ends the room", () => {
  for (const status of ["scheduled", "live"] as const) {
    const s = liveReducer({ ...initialLiveState, status }, { type: "serverError", message: "Buổi live đã kết thúc" });
    assert.equal(s.status, "ended");
  }
});

test("serverError with code socket.liveEnded ends the room whatever the language of the message", () => {
  for (const status of ["scheduled", "live"] as const) {
    const s = liveReducer(
      { ...initialLiveState, status },
      { type: "serverError", message: "This live stream has ended", code: "socket.liveEnded" },
    );
    assert.equal(s.status, "ended");
  }
});

test("serverError without a code and the old Vietnamese message still ends the room", () => {
  const s = liveReducer({ ...initialLiveState, status: "live" }, { type: "serverError", message: "Buổi live đã kết thúc" });
  assert.equal(s.status, "ended");
});

test("serverError with an unknown code leaves the state alone", () => {
  const before = { ...initialLiveState, status: "live" as const };
  const s = liveReducer(before, { type: "serverError", message: "Something else", code: "socket.other" });
  assert.equal(s, before);
});

test("serverError 'chưa bắt đầu' only keeps scheduled, never downgrades", () => {
  const m = "Buổi live chưa bắt đầu";
  assert.equal(liveReducer({ ...initialLiveState, status: "scheduled" }, { type: "serverError", message: m }).status, "scheduled");
  assert.equal(liveReducer({ ...initialLiveState, status: "live" }, { type: "serverError", message: m }).status, "live");
  assert.equal(liveReducer({ ...initialLiveState, status: "ended" }, { type: "serverError", message: m }).status, "ended");
});

test("other server errors never change status", () => {
  for (const message of ["Bạn gửi quá nhanh, chờ chút nhé", "Dịch vụ tạm thời không khả dụng", "x"]) {
    for (const status of ["scheduled", "live", "ended"] as const) {
      assert.equal(liveReducer({ ...initialLiveState, status }, { type: "serverError", message }).status, status);
    }
  }
});

test("started sets live unless ended", () => {
  assert.equal(liveReducer({ ...initialLiveState, status: "scheduled" }, { type: "started" }).status, "live");
  assert.equal(liveReducer({ ...initialLiveState, status: "ended" }, { type: "started" }).status, "ended");
});
