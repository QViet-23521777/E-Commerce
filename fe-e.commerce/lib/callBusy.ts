// Whether this tab has a call up, for code outside the call module. No imports
// at all: the test runner loads this file as raw .ts (node --test).
//
// A language switch reconnects the socket so the server sees the new language,
// but CallProvider treats every reconnect as a lost connection and drops a call
// that is still being set up. So the switch waits for the call to end.

export type CallPhase = "idle" | "outgoing" | "incoming" | "connecting" | "in-call";

let phase: CallPhase = "idle";
let pending: (() => void) | null = null;

/** Reconnecting is safe only while no call is ringing, connecting or up. */
export function reconnectNow(p: CallPhase): boolean {
  return p === "idle";
}

/** CallProvider reports each phase change. Back at idle, a deferred job runs once. */
export function setCallPhase(p: CallPhase): void {
  phase = p;
  if (!reconnectNow(p) || !pending) return;
  const job = pending;
  pending = null;
  job();
}

/** Run now if no call is up, otherwise when the call ends. A later job replaces a waiting one. */
export function runWhenCallIdle(job: () => void): void {
  if (reconnectNow(phase)) job();
  else pending = job;
}
