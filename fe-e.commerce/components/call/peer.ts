// One RTCPeerConnection for one call. Signals are applied strictly in arrival
// order, and ICE that comes before the remote description is held until it is set.

export type SignalKind = "offer" | "answer" | "ice";
export type Signal = { kind: SignalKind; data: unknown };

export type Peer = {
  /** Apply a relayed webrtc:offer / answer / ice. */
  signal(s: Signal): void;
  /** Close the connection; later signals are ignored. Does not stop the local tracks. */
  close(): void;
};

type PeerOptions = {
  iceServers: RTCIceServer[];
  stream: MediaStream;
  /** The caller makes the offer; the callee answers it. */
  initiator: boolean;
  send(kind: SignalKind, data: unknown): void;
  onRemoteStream(stream: MediaStream): void;
  onState(state: RTCPeerConnectionState): void;
};

export function createPeer(o: PeerOptions): Peer {
  const pc = new RTCPeerConnection({ iceServers: o.iceServers });
  const pendingIce: RTCIceCandidateInit[] = [];
  let closed = false;
  let chain: Promise<void> = Promise.resolve();

  const enqueue = (step: () => Promise<void>) => {
    chain = chain.then(() => (closed ? undefined : step())).catch(() => {
      // A bad SDP/candidate from the peer: the connection timeout ends the call.
    });
  };

  const flushIce = async () => {
    while (pendingIce.length) await pc.addIceCandidate(pendingIce.shift());
  };

  for (const track of o.stream.getTracks()) pc.addTrack(track, o.stream);

  pc.onicecandidate = (e) => {
    if (e.candidate) o.send("ice", e.candidate.toJSON());
  };
  pc.ontrack = (e) => {
    o.onRemoteStream(e.streams[0] ?? new MediaStream([e.track]));
  };
  pc.onconnectionstatechange = () => {
    if (!closed) o.onState(pc.connectionState);
  };

  if (o.initiator) {
    enqueue(async () => {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      o.send("offer", { type: offer.type, sdp: offer.sdp });
    });
  }

  return {
    signal(s) {
      enqueue(async () => {
        if (s.kind === "offer") {
          await pc.setRemoteDescription(s.data as RTCSessionDescriptionInit);
          await flushIce();
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          o.send("answer", { type: answer.type, sdp: answer.sdp });
        } else if (s.kind === "answer") {
          await pc.setRemoteDescription(s.data as RTCSessionDescriptionInit);
          await flushIce();
        } else if (!pc.remoteDescription) {
          pendingIce.push(s.data as RTCIceCandidateInit);
        } else {
          await pc.addIceCandidate(s.data as RTCIceCandidateInit);
        }
      });
    },
    close() {
      if (closed) return;
      closed = true;
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
    },
  };
}
