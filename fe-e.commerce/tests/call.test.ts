import { test } from "node:test";
import assert from "node:assert/strict";
import {
  type CallInfo,
  type CallState,
  VIDEO_CONSTRAINTS,
  RING_WATCHDOG_MS,
  callErrorText,
  callIsGone,
  callReducer,
  ringIsStale,
  toCallInfo,
} from "../lib/callState.ts";
import { callMessageLabel } from "../lib/callLabel.ts";

const CALL: CallInfo = { id: "c1", conversationId: "conv1", peerId: "u2", peerName: "Bình" };
const OTHER: CallInfo = { id: "c2", conversationId: "conv2", peerId: "u3", peerName: "Chi" };
const IDLE: CallState = { phase: "idle" };
const OUT_OWNED: CallState = { phase: "outgoing", call: CALL, owner: true };
const OUT_ELSEWHERE: CallState = { phase: "outgoing", call: CALL, owner: false };
const INCOMING: CallState = { phase: "incoming", call: CALL };
const CONNECTING: CallState = { phase: "connecting", call: CALL, role: "caller" };
const IN_CALL: CallState = { phase: "in-call", call: CALL, role: "callee", since: 1000 };

const accepted = (mySocket: string) =>
  ({ type: "accepted", callId: "c1", mySocket, callerSocket: "sA", calleeSocket: "sB" }) as const;

test("dial from idle places an outgoing call owned by this tab", () => {
  assert.deepEqual(callReducer(IDLE, { type: "dial", call: CALL }), OUT_OWNED);
});

test("dial claims ownership when this tab's own ringing echo arrived first", () => {
  assert.deepEqual(callReducer(OUT_ELSEWHERE, { type: "dial", call: CALL }), OUT_OWNED);
});

test("accepted on the caller socket while outgoing → connecting as caller", () => {
  assert.deepEqual(callReducer(OUT_OWNED, accepted("sA")), {
    phase: "connecting",
    call: CALL,
    role: "caller",
  });
});

test("accepted on the callee socket while incoming → connecting as callee", () => {
  assert.deepEqual(callReducer(INCOMING, accepted("sB")), {
    phase: "connecting",
    call: CALL,
    role: "callee",
  });
});

test("accepted on another device while incoming → idle with a notice", () => {
  assert.deepEqual(callReducer(INCOMING, accepted("sX")), {
    phase: "idle",
    notice: "Đã nghe ở thiết bị khác",
  });
});

test("accepted for an outgoing call this tab does not own → idle", () => {
  assert.deepEqual(callReducer(OUT_ELSEWHERE, accepted("sX")), { phase: "idle" });
});

test("accepted for another call id → unchanged", () => {
  const a = { ...accepted("sB"), callId: "c9" };
  assert.equal(callReducer(INCOMING, a), INCOMING);
  assert.equal(callReducer(OUT_OWNED, a), OUT_OWNED);
});

test("connected moves connecting → in-call with the start time", () => {
  assert.deepEqual(callReducer(CONNECTING, { type: "connected", at: 5000 }), {
    phase: "in-call",
    call: CALL,
    role: "caller",
    since: 5000,
  });
  assert.equal(callReducer(IN_CALL, { type: "connected", at: 9000 }), IN_CALL);
});

test("ended for the current call → idle with the matching notice", () => {
  assert.deepEqual(callReducer(OUT_OWNED, { type: "ended", callId: "c1", status: "missed" }), {
    phase: "idle",
    notice: "Không ai nghe máy",
    endedId: "c1",
  });
  assert.deepEqual(callReducer(OUT_OWNED, { type: "ended", callId: "c1", status: "rejected" }), {
    phase: "idle",
    notice: "Cuộc gọi bị từ chối",
    endedId: "c1",
  });
  assert.deepEqual(callReducer(IN_CALL, { type: "ended", callId: "c1", status: "ended" }), {
    phase: "idle",
    endedId: "c1",
  });
  assert.deepEqual(callReducer(INCOMING, { type: "ended", callId: "c1", status: "cancelled" }), {
    phase: "idle",
    endedId: "c1",
  });
});

test("ended missed while still ringing on the callee side → 'Cuộc gọi nhỡ'", () => {
  assert.deepEqual(callReducer(INCOMING, { type: "ended", callId: "c1", status: "missed" }), {
    phase: "idle",
    notice: "Cuộc gọi nhỡ",
    endedId: "c1",
  });
});

test("ended for another call id → unchanged", () => {
  assert.equal(callReducer(IN_CALL, { type: "ended", callId: "c2", status: "ended" }), IN_CALL);
  assert.deepEqual(callReducer(IDLE, { type: "ended", callId: "c1", status: "ended" }), {
    phase: "idle",
    endedId: "c1",
  });
});

test("incoming from idle rings; while busy it is ignored (one call at a time)", () => {
  assert.deepEqual(callReducer(IDLE, { type: "incoming", call: CALL }), INCOMING);
  for (const s of [OUT_OWNED, INCOMING, CONNECTING, IN_CALL]) {
    assert.equal(callReducer(s, { type: "incoming", call: OTHER }), s);
  }
});

test("ringingElsewhere for the call this tab is dialing → unchanged", () => {
  assert.equal(callReducer(OUT_OWNED, { type: "ringingElsewhere", call: CALL }), OUT_OWNED);
});

test("ringingElsewhere from idle → outgoing not owned", () => {
  assert.deepEqual(callReducer(IDLE, { type: "ringingElsewhere", call: CALL }), OUT_ELSEWHERE);
  assert.equal(callReducer(IN_CALL, { type: "ringingElsewhere", call: OTHER }), IN_CALL);
});

test("fail and reset return to idle", () => {
  assert.deepEqual(callReducer(CONNECTING, { type: "fail", notice: "Không kết nối được" }), {
    phase: "idle",
    notice: "Không kết nối được",
  });
  assert.deepEqual(callReducer(IN_CALL, { type: "reset" }), { phase: "idle" });
});

test("toCallInfo picks the other party as the peer", () => {
  const view = {
    id: "c1",
    conversationId: "conv1",
    callerId: "u1",
    calleeId: "u2",
    callerName: "An",
    calleeName: "Bình",
  };
  assert.deepEqual(toCallInfo(view, "u1"), CALL);
  assert.deepEqual(toCallInfo(view, "u2"), { ...CALL, peerId: "u1", peerName: "An" });
});

test("VIDEO_CONSTRAINTS has max 1280x720 and 30fps", () => {
  assert.deepEqual(VIDEO_CONSTRAINTS.video, {
    width: { ideal: 1280, max: 1280 },
    height: { ideal: 720, max: 720 },
    frameRate: { max: 30 },
  });
});

test("callMessageLabel missed/rejected/cancelled", () => {
  assert.equal(callMessageLabel("missed", null), "Cuộc gọi nhỡ");
  assert.equal(callMessageLabel("rejected", null), "Cuộc gọi bị từ chối");
  assert.equal(callMessageLabel("cancelled", null), "Cuộc gọi đã huỷ");
});

test("callMessageLabel ended 45 s", () => {
  assert.equal(callMessageLabel("ended", 45), "Cuộc gọi video · 45 giây");
  assert.equal(callMessageLabel("ended", null), "Cuộc gọi video · 0 giây");
});

test("callMessageLabel ended 125 s", () => {
  assert.equal(callMessageLabel("ended", 125), "Cuộc gọi video · 2 phút");
  assert.equal(callMessageLabel("ended", 60), "Cuộc gọi video · 1 phút");
});

test("ended before dial: the late dial and later ring events for that call are ignored", () => {
  const after = callReducer({ phase: "idle" }, { type: "ended", callId: "c1", status: "missed" });
  assert.deepEqual(after, { phase: "idle", endedId: "c1" });
  assert.equal(callReducer(after, { type: "dial", call: CALL }), after);
  assert.equal(callReducer(after, { type: "incoming", call: CALL }), after);
  assert.equal(callReducer(after, { type: "ringingElsewhere", call: CALL }), after);
  // a different call is still accepted
  const other = { ...CALL, id: "c2" };
  assert.equal(callReducer(after, { type: "dial", call: other }).phase, "outgoing");
});

test("ringIsStale: only outgoing/incoming, and only when the server dropped the call", () => {
  const out: CallState = { phase: "outgoing", call: CALL, owner: true };
  const inc: CallState = { phase: "incoming", call: CALL };
  assert.equal(ringIsStale(out, null), true);
  assert.equal(ringIsStale(inc, { id: "other", status: "ringing" }), true);
  assert.equal(ringIsStale(inc, { id: "c1", status: "missed" }), true);
  assert.equal(ringIsStale(out, { id: "c1", status: "ringing" }), false);
  assert.equal(ringIsStale(out, { id: "c1", status: "accepted" }), false); // call:accepted merely late
  assert.equal(ringIsStale({ phase: "idle" }, null), false);
  assert.equal(ringIsStale({ phase: "in-call", call: CALL, role: "caller" }, null), false);
  assert.ok(RING_WATCHDOG_MS > 35_000);
});

test("callIsGone: heartbeat 404/409 mean the server ended the call", () => {
  assert.equal(callIsGone(404), true);
  assert.equal(callIsGone(409), true);
  assert.equal(callIsGone(401), false);
  assert.equal(callIsGone(undefined), false);
});

test("callErrorText maps statuses to Vietnamese copy", () => {
  assert.equal(callErrorText(409), "Người này đang bận");
  assert.equal(callErrorText(403), "Bạn không thể gọi trong cuộc trò chuyện này");
  assert.equal(callErrorText(404), "Cuộc gọi không còn tồn tại");
  assert.equal(callErrorText(500), "Không gọi được, vui lòng thử lại");
  assert.equal(callErrorText(undefined), "Không gọi được, vui lòng thử lại");
});

test("ended while outgoing (echo first) remembers the id, so the late dial is ignored", () => {
  const out = callReducer({ phase: "idle" }, { type: "ringingElsewhere", call: CALL });
  const ended = callReducer(out, { type: "ended", callId: CALL.id, status: "rejected" });
  assert.equal(ended.phase, "idle");
  assert.equal((ended as { endedId?: string }).endedId, CALL.id);
  assert.equal(callReducer(ended, { type: "dial", call: CALL }), ended);
});
