// Pure state machine for 1-1 video calls. No imports at all: the test runner
// loads this file as raw .ts (node --test), and lib/call.ts re-exports it.

/** The call as this tab sees it: the peer is always the other party. */
export type CallInfo = { id: string; conversationId: string; peerId: string; peerName: string };

export type CallState =
  | { phase: "idle"; notice?: string }
  | { phase: "outgoing"; call: CallInfo; owner: boolean } // owner = this tab placed it
  | { phase: "incoming"; call: CallInfo }
  | { phase: "connecting" | "in-call"; call: CallInfo; role: "caller" | "callee"; since?: number };

export type CallAction =
  | { type: "dial"; call: CallInfo }
  | { type: "ringingElsewhere"; call: CallInfo }
  | { type: "incoming"; call: CallInfo }
  | { type: "accepted"; callId: string; mySocket: string; callerSocket: string; calleeSocket: string }
  | { type: "connected"; at: number }
  | { type: "ended"; callId: string; status: string }
  | { type: "fail"; notice: string }
  | { type: "reset" };

/** Camera capture: 720p at most 30 fps. Audio is requested alongside. */
export const VIDEO_CONSTRAINTS: MediaStreamConstraints = {
  video: {
    width: { ideal: 1280, max: 1280 },
    height: { ideal: 720, max: 720 },
    frameRate: { max: 30 },
  },
};

type CallParties = {
  id: string;
  conversationId: string;
  callerId: string;
  calleeId: string;
  callerName: string;
  calleeName: string;
};

/** CallView → CallInfo from the point of view of user `me`. */
export function toCallInfo(v: CallParties, me: string | null): CallInfo {
  const iAmCaller = v.callerId === me;
  return {
    id: v.id,
    conversationId: v.conversationId,
    peerId: iAmCaller ? v.calleeId : v.callerId,
    peerName: iAmCaller ? v.calleeName : v.callerName,
  };
}

function endNotice(s: CallState, status: string): string | undefined {
  if (status === "missed") return s.phase === "incoming" ? "Cuộc gọi nhỡ" : "Không ai nghe máy";
  if (status === "rejected") return "Cuộc gọi bị từ chối";
  return undefined;
}

const idle = (notice?: string): CallState => (notice ? { phase: "idle", notice } : { phase: "idle" });

export function callReducer(s: CallState, a: CallAction): CallState {
  switch (a.type) {
    case "dial":
      // The server echoes call:ringing to every caller tab, this one included;
      // if that echo won the race, claim the call now.
      if (s.phase === "idle" || (s.phase === "outgoing" && s.call.id === a.call.id)) {
        return { phase: "outgoing", call: a.call, owner: true };
      }
      return s;
    case "ringingElsewhere":
      if (s.phase === "idle") return { phase: "outgoing", call: a.call, owner: false };
      return s;
    case "incoming":
      if (s.phase === "idle") return { phase: "incoming", call: a.call };
      return s; // one call at a time
    case "accepted":
      if (s.phase === "outgoing" && s.call.id === a.callId) {
        if (s.owner && a.mySocket === a.callerSocket) {
          return { phase: "connecting", call: s.call, role: "caller" };
        }
        return idle();
      }
      if (s.phase === "incoming" && s.call.id === a.callId) {
        if (a.mySocket === a.calleeSocket) return { phase: "connecting", call: s.call, role: "callee" };
        return idle("Đã nghe ở thiết bị khác");
      }
      return s;
    case "connected":
      if (s.phase === "connecting") return { phase: "in-call", call: s.call, role: s.role, since: a.at };
      return s;
    case "ended":
      if (s.phase !== "idle" && s.call.id === a.callId) return idle(endNotice(s, a.status));
      return s;
    case "fail":
      return idle(a.notice);
    case "reset":
      return idle();
  }
}
