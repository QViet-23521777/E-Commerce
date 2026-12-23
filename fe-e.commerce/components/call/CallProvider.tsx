"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import {
  type CallAction,
  type CallApiError,
  type CallInfo,
  type CallNotice,
  type CallState,
  RING_WATCHDOG_MS,
  VIDEO_CONSTRAINTS,
  acceptCall,
  callErrorCode,
  callIsGone,
  callReducer,
  ringIsStale,
  cancelCall,
  endCall,
  getActiveCall,
  getIceServers,
  heartbeat,
  rejectCall,
  startCall,
  toCallInfo,
} from "@/lib/call";
import { subscribeAuth } from "@/lib/auth";
import { setCallPhase } from "@/lib/callBusy";
import { currentUserId } from "@/lib/chat";
import { getSocket, useSocketConnected, useSocketEvent } from "@/lib/socket";
import { type Peer, type Signal, type SignalKind, createPeer } from "./peer";
import CallDialog from "./CallDialog";

const HEARTBEAT_MS = 30_000;
const CONNECT_TIMEOUT_MS = 20_000;
const DISCONNECT_GRACE_MS = 15_000;
const NOTICE_MS = 4_000;
const FALLBACK_ICE: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];

// Notice codes; the dialog translates them at render time.
const NO_MEDIA: CallNotice = "noMedia";
const NO_CONNECTION: CallNotice = "noConnection";
const LOST: CallNotice = "lost";

type CallControls = { state: CallState; call(conversationId: string): void; busy: boolean };

const CallContext = createContext<CallControls | null>(null);

export function useCallControls(): CallControls {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error("useCallControls must be used inside CallProvider"); // i18n-ignore developer error
  return ctx;
}

type Incoming = { callId: string; conversationId: string; callerId: string; callerName: string };
type Ringing = { callId: string; conversationId: string; calleeId: string; calleeName: string };
type Accepted = { callId: string; callerSocket: string; calleeSocket: string };
type Ended = { callId: string; status: string };
type Relayed = { callId: string; data: unknown };

const media = () => navigator.mediaDevices.getUserMedia({ ...VIDEO_CONSTRAINTS, audio: true });
const stopStream = (s: MediaStream | null) => s?.getTracks().forEach((t) => t.stop());
const errorCode = (e: unknown) => callErrorCode((e as CallApiError)?.status);

/** The call this tab is on (any phase but idle), or null. */
const liveCall = (s: CallState): CallInfo | null => (s.phase === "idle" ? null : s.call);

/**
 * Owns the tab's one call: state machine, local media, the RTCPeerConnection,
 * timers and the call API. One call at a time; every exit back to idle stops
 * the tracks and closes the connection.
 */
export default function CallProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<CallState>({ phase: "idle" });
  const [dialing, setDialing] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [notice, setNotice] = useState<CallNotice | null>(null);

  const stateRef = useRef<CallState>({ phase: "idle" });
  const dialingRef = useRef(false);
  const answeringRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<Peer | null>(null);
  const bufferRef = useRef<Signal[]>([]); // signals that arrived before the peer existed
  const timers = useRef<{
    connect?: ReturnType<typeof setTimeout>;
    disconnect?: ReturnType<typeof setTimeout>;
    heartbeat?: ReturnType<typeof setInterval>;
    notice?: ReturnType<typeof setTimeout>;
    ring?: ReturnType<typeof setTimeout>;
  }>({});

  const clearCallTimers = () => {
    const t = timers.current;
    clearTimeout(t.connect);
    clearTimeout(t.disconnect);
    clearInterval(t.heartbeat);
    clearTimeout(t.ring);
    t.connect = t.disconnect = t.heartbeat = t.ring = undefined;
  };

  const teardown = () => {
    clearCallTimers();
    peerRef.current?.close();
    peerRef.current = null;
    bufferRef.current = [];
    stopStream(streamRef.current);
    streamRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setMicOn(true);
    setCamOn(true);
  };

  const showNotice = (text: CallNotice) => {
    clearTimeout(timers.current.notice);
    setNotice(text);
    timers.current.notice = setTimeout(() => setNotice(null), NOTICE_MS);
  };

  /** If no call:ended/accepted shows up, ask the server whether the call still rings. */
  const watchRing = (id: string) => {
    timers.current.ring = setTimeout(() => {
      void (async () => {
        const s = stateRef.current;
        if (!isOn(id)) return;
        let view;
        try {
          view = await getActiveCall();
        } catch {
          return;
        }
        const now = stateRef.current;
        if (!isOn(id) || !ringIsStale(now, view)) return;
        const owner = now.phase === "outgoing" && now.owner;
        apply({ type: "ended", callId: id, status: "missed" });
        if (owner || s.phase === "outgoing") void cancelCall(id).catch(() => {});
      })();
    }, RING_WATCHDOG_MS);
  };

  const apply = (a: CallAction) => {
    const prev = stateRef.current;
    const next = callReducer(prev, a);
    if (next === prev) return;
    stateRef.current = next;
    setState(next);
    clearTimeout(timers.current.ring);
    timers.current.ring = undefined;
    if (next.phase === "outgoing" || next.phase === "incoming") watchRing(next.call.id);
    if (next.phase === "idle") {
      teardown();
      if (next.notice) showNotice(next.notice);
    } else if (next.phase === "connecting" && prev.phase !== "connecting") {
      void startPeer(next.call, next.role);
    } else if (next.phase === "in-call" && prev.phase === "connecting") {
      clearTimeout(timers.current.connect);
      const id = next.call.id;
      timers.current.heartbeat = setInterval(
        () =>
          void heartbeat(id).catch((e: CallApiError) => {
            if (callIsGone(e?.status)) apply({ type: "ended", callId: id, status: "ended" });
          }),
        HEARTBEAT_MS,
      );
    }
    // Last, so a language switch that waited for this call reconnects after teardown.
    setCallPhase(next.phase);
  };

  // No provider, no call: never leave a deferred reconnect waiting.
  useEffect(() => () => setCallPhase("idle"), []);

  /** A notice that must not clobber a call that started meanwhile. */
  const notifyIfIdle = (text: CallNotice) => {
    if (stateRef.current.phase === "idle") apply({ type: "fail", notice: text });
  };

  const current = (): CallState => stateRef.current;
  const isOn = (id: string) => liveCall(stateRef.current)?.id === id;

  const isMedia = (id: string) => {
    const s = stateRef.current;
    return (s.phase === "connecting" || s.phase === "in-call") && s.call.id === id;
  };

  const failCall = (id: string, text: CallNotice) => {
    if (!isOn(id)) return;
    apply({ type: "fail", notice: text });
    void endCall(id).catch(() => {});
  };

  const onPeerState = (id: string, st: RTCPeerConnectionState) => {
    if (!isMedia(id)) return;
    const t = timers.current;
    if (st === "connected") {
      clearTimeout(t.disconnect);
      t.disconnect = undefined;
      apply({ type: "connected", at: Date.now() });
    } else if (st === "failed") {
      failCall(id, NO_CONNECTION);
    } else if (st === "disconnected" && !t.disconnect) {
      t.disconnect = setTimeout(() => failCall(id, NO_CONNECTION), DISCONNECT_GRACE_MS);
    }
  };

  const startPeer = async (call: CallInfo, role: "caller" | "callee") => {
    timers.current.connect = setTimeout(() => {
      if (stateRef.current.phase === "connecting" && isOn(call.id)) failCall(call.id, NO_CONNECTION);
    }, CONNECT_TIMEOUT_MS);

    let iceServers: RTCIceServer[];
    try {
      iceServers = await getIceServers();
      if (iceServers.length === 0) iceServers = FALLBACK_ICE;
    } catch {
      iceServers = FALLBACK_ICE;
    }
    if (!isMedia(call.id) || peerRef.current) return;
    const stream = streamRef.current;
    if (!stream) {
      failCall(call.id, NO_CONNECTION);
      return;
    }

    const socket = getSocket();
    const peer = createPeer({
      iceServers,
      stream,
      initiator: role === "caller",
      send: (kind, data) => socket.emit(`webrtc:${kind}`, { callId: call.id, data }),
      onRemoteStream: setRemoteStream,
      onState: (st) => onPeerState(call.id, st),
    });
    peerRef.current = peer;
    const buffered = bufferRef.current;
    bufferRef.current = [];
    for (const s of buffered) peer.signal(s);
  };

  // ---- user actions ----

  const placeCall = async (conversationId: string) => {
    if (dialingRef.current || stateRef.current.phase !== "idle") return;
    dialingRef.current = true;
    setDialing(true);
    try {
      let stream: MediaStream;
      try {
        stream = await media();
      } catch {
        notifyIfIdle(NO_MEDIA); // no request is sent
        return;
      }
      const socketId = getSocket().id;
      if (!socketId) {
        stopStream(stream);
        notifyIfIdle(LOST);
        return;
      }
      let view;
      try {
        view = await startCall(conversationId, socketId);
      } catch (e) {
        stopStream(stream);
        notifyIfIdle(errorCode(e));
        return;
      }
      apply({ type: "dial", call: toCallInfo(view, currentUserId()) });
      const now = current(); // a fresh read: apply() just changed it
      if (now.phase === "outgoing" && now.call.id === view.id) {
        streamRef.current = stream;
        setLocalStream(stream);
      } else {
        // Something else took over this tab while the request was in flight.
        stopStream(stream);
        void cancelCall(view.id).catch(() => {});
      }
    } finally {
      dialingRef.current = false;
      setDialing(false);
    }
  };

  const answer = async () => {
    const s = stateRef.current;
    if (s.phase !== "incoming" || answeringRef.current) return;
    const id = s.call.id;
    answeringRef.current = true;
    try {
      let stream: MediaStream;
      try {
        stream = await media();
      } catch {
        // The call is still ringing: decline it so the caller is not left waiting.
        if (isOn(id)) apply({ type: "fail", notice: NO_MEDIA });
        void rejectCall(id).catch(() => {});
        return;
      }
      if (stateRef.current.phase !== "incoming" || !isOn(id)) {
        stopStream(stream);
        return;
      }
      const socketId = getSocket().id;
      if (!socketId) {
        stopStream(stream);
        apply({ type: "fail", notice: LOST });
        return;
      }
      // Held before the request: call:accepted can arrive before the response.
      streamRef.current = stream;
      setLocalStream(stream);
      try {
        await acceptCall(id, socketId);
      } catch (e) {
        // 404/409 here means the call ended (missed / cancelled) before the answer landed.
        if (isOn(id)) apply({ type: "fail", notice: callIsGone((e as CallApiError)?.status) ? "ended" : errorCode(e) });
      }
    } finally {
      answeringRef.current = false;
    }
  };

  const leave = (request: (id: string) => Promise<void>) => {
    const call = liveCall(stateRef.current);
    if (!call) return;
    apply({ type: "reset" });
    void request(call.id).catch(() => {});
  };

  const toggleMic = () => {
    const on = !micOn;
    streamRef.current?.getAudioTracks().forEach((t) => (t.enabled = on));
    setMicOn(on);
  };

  const toggleCam = () => {
    const on = !camOn;
    streamRef.current?.getVideoTracks().forEach((t) => (t.enabled = on));
    setCamOn(on);
  };

  // ---- server events ----

  useSocketEvent<Incoming>("call:incoming", (p) =>
    apply({
      type: "incoming",
      call: { id: p.callId, conversationId: p.conversationId, peerId: p.callerId, peerName: p.callerName },
    }),
  );
  useSocketEvent<Ringing>("call:ringing", (p) =>
    apply({
      type: "ringingElsewhere",
      call: { id: p.callId, conversationId: p.conversationId, peerId: p.calleeId, peerName: p.calleeName },
    }),
  );
  useSocketEvent<Accepted>("call:accepted", (p) =>
    apply({
      type: "accepted",
      callId: p.callId,
      mySocket: getSocket().id ?? "",
      callerSocket: p.callerSocket,
      calleeSocket: p.calleeSocket,
    }),
  );
  useSocketEvent<Ended>("call:ended", (p) => apply({ type: "ended", callId: p.callId, status: p.status }));

  const relay = (kind: SignalKind) => (p: Relayed) => {
    if (!p || !isOn(p.callId)) return;
    const sig: Signal = { kind, data: p.data };
    if (peerRef.current) peerRef.current.signal(sig);
    else bufferRef.current.push(sig);
  };
  useSocketEvent<Relayed>("webrtc:offer", relay("offer"));
  useSocketEvent<Relayed>("webrtc:answer", relay("answer"));
  useSocketEvent<Relayed>("webrtc:ice", relay("ice"));

  // Every (re)connect gives this tab a new socket id, so the ids the server
  // stored for a call still being set up are stale. A call already in media
  // keeps going: it is peer-to-peer. Then catch up with what the server holds.
  useSocketConnected(() => {
    // A guest socket (livestream viewer) has no calls; asking would 401 and
    // bounce the guest to the login page.
    if (!currentUserId()) return;
    void (async () => {
      const s = stateRef.current;
      if (s.phase === "outgoing" && s.owner) {
        apply({ type: "fail", notice: LOST });
        await cancelCall(s.call.id).catch(() => {});
      } else if (s.phase === "connecting") {
        apply({ type: "fail", notice: LOST });
        await endCall(s.call.id).catch(() => {});
      }
      let view;
      try {
        view = await getActiveCall();
      } catch {
        return;
      }
      const now = stateRef.current;
      const me = currentUserId();
      if (now.phase === "idle") {
        if (view?.status === "ringing" && view.calleeId === me) {
          apply({ type: "incoming", call: toCallInfo(view, me) });
        }
      } else if (!view || view.id !== now.call.id) {
        apply({ type: "reset" });
      }
    })();
  });

  // Sign-out or an account switch ends this tab's call: no camera, no ringtone
  // for the previous user. The request is best effort (the token may be gone).
  useEffect(() => {
    let user = currentUserId();
    const t = timers.current;
    const unsubscribe = subscribeAuth(() => {
      const now = currentUserId();
      if (now === user) return;
      user = now;
      const s = stateRef.current;
      if (s.phase === "idle") return;
      const id = s.call.id;
      const request =
        s.phase === "incoming" ? rejectCall : s.phase === "outgoing" ? cancelCall : endCall;
      apply({ type: "reset" });
      void request(id).catch(() => {});
    });
    return () => {
      unsubscribe();
      clearTimeout(t.notice);
      teardown();
    };
    // apply/teardown only touch refs and state setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const controls: CallControls = {
    state,
    call: (conversationId) => void placeCall(conversationId),
    busy: dialing || state.phase !== "idle",
  };

  return (
    <CallContext.Provider value={controls}>
      {children}
      <CallDialog
        state={state}
        notice={notice}
        localStream={localStream}
        remoteStream={remoteStream}
        micOn={micOn}
        camOn={camOn}
        onAccept={() => void answer()}
        onReject={() => leave(rejectCall)}
        onCancel={() => leave(cancelCall)}
        onHangUp={() => leave(endCall)}
        onToggleMic={toggleMic}
        onToggleCam={toggleCam}
      />
    </CallContext.Provider>
  );
}
