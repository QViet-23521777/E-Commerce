import { test } from "node:test";
import assert from "node:assert/strict";
import { reconnectNow, runWhenCallIdle, setCallPhase } from "../lib/callBusy.ts";

test("reconnectNow: only an idle call lets the socket reconnect", () => {
  assert.equal(reconnectNow("idle"), true);
  for (const phase of ["outgoing", "incoming", "connecting", "in-call"] as const) {
    assert.equal(reconnectNow(phase), false, phase);
  }
});

test("runWhenCallIdle runs at once while no call is up", () => {
  setCallPhase("idle");
  let runs = 0;
  runWhenCallIdle(() => runs++);
  assert.equal(runs, 1);
});

test("runWhenCallIdle waits for the call to end, then runs once", () => {
  setCallPhase("outgoing");
  let runs = 0;
  runWhenCallIdle(() => runs++);
  runWhenCallIdle(() => runs++); // a second switch replaces the first
  assert.equal(runs, 0);
  setCallPhase("connecting");
  setCallPhase("in-call");
  assert.equal(runs, 0);
  setCallPhase("idle");
  assert.equal(runs, 1);
  setCallPhase("idle");
  assert.equal(runs, 1);
});
