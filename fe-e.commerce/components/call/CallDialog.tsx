"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from "lucide-react";
import { useTranslations } from "next-intl";
import type { CallNotice, CallState } from "@/lib/call";
import { translateOr } from "@/lib/i18nKeys";
import { chatInitials } from "@/lib/chat";

type Props = {
  state: CallState;
  notice: CallNotice | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  micOn: boolean;
  camOn: boolean;
  onAccept(): void;
  onReject(): void;
  onCancel(): void;
  onHangUp(): void;
  onToggleMic(): void;
  onToggleCam(): void;
};

function mmss(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Looping two-tone beep while a call is ringing in. Browsers may block it until the user has interacted. */
function useRingTone(on: boolean) {
  useEffect(() => {
    if (!on || typeof window === "undefined" || !window.AudioContext) return;
    const ctx = new AudioContext();
    const beep = () => {
      if (ctx.state === "closed") return;
      for (const [freq, at] of [
        [440, 0],
        [480, 0.5],
      ] as const) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = freq;
        gain.gain.value = 0.08;
        osc.connect(gain).connect(ctx.destination);
        osc.start(ctx.currentTime + at);
        osc.stop(ctx.currentTime + at + 0.35);
      }
    };
    beep();
    const iv = setInterval(beep, 2000);
    return () => {
      clearInterval(iv);
      void ctx.close().catch(() => {});
    };
  }, [on]);
}

function StreamVideo({ stream, muted, className }: { stream: MediaStream | null; muted?: boolean; className: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted={muted} className={className} />;
}

function Timer({ since }: { since?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, []);
  return <span className="font-mono tabular-nums">{since ? mmss(now - since) : "00:00"}</span>;
}

const roundBtn =
  "w-12 h-12 rounded-full flex items-center justify-center transition-transform active:scale-[0.95]";

function Avatar({ name }: { name: string }) {
  return (
    <div className="w-14 h-14 rounded-full bg-deep-navy text-primary-container flex items-center justify-center text-lg font-bold shrink-0">
      {chatInitials(name)}
    </div>
  );
}

export default function CallDialog(p: Props) {
  const t = useTranslations("call");
  const { state } = p;
  useRingTone(state.phase === "incoming");

  return (
    <>
      {state.phase === "incoming" && (
        <div className="fixed top-6 right-6 z-[200] w-80 bg-white border-2 border-deep-navy rounded-2xl p-4 shadow-xl">
          <p className="text-[11px] font-bold text-primary uppercase tracking-widest">{t("incoming")}</p>
          <div className="flex items-center gap-3 mt-3">
            <Avatar name={state.call.peerName} />
            <div className="min-w-0">
              <p className="font-bold text-deep-navy truncate">{state.call.peerName}</p>
              <p className="text-xs text-on-surface-variant">{t("videoCall")}</p>
            </div>
          </div>
          <div className="flex gap-2 mt-4">
            <button
              type="button"
              onClick={p.onReject}
              className="flex-1 h-10 inline-flex items-center justify-center gap-1.5 rounded-lg bg-error text-white text-xs font-bold uppercase tracking-wide active:scale-[0.97] transition-transform"
            >
              <PhoneOff className="w-4 h-4" /> {t("reject")}
            </button>
            <button
              type="button"
              onClick={p.onAccept}
              className="flex-1 h-10 inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary-container text-deep-navy text-xs font-bold uppercase tracking-wide active:scale-[0.97] transition-transform"
            >
              <Phone className="w-4 h-4" /> {t("accept")}
            </button>
          </div>
        </div>
      )}

      {state.phase === "outgoing" && (
        <div className="fixed top-6 right-6 z-[200] w-80 bg-white border-2 border-deep-navy rounded-2xl p-4 shadow-xl">
          <p className="text-[11px] font-bold text-primary uppercase tracking-widest">{t("videoCall")}</p>
          <div className="flex items-center gap-3 mt-3">
            <Avatar name={state.call.peerName} />
            <div className="min-w-0">
              <p className="font-bold text-deep-navy truncate">{state.call.peerName}</p>
              <p className="text-xs text-on-surface-variant">{t("calling")}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={p.onCancel}
            className="mt-4 w-full h-10 inline-flex items-center justify-center gap-1.5 rounded-lg bg-error text-white text-xs font-bold uppercase tracking-wide active:scale-[0.97] transition-transform"
          >
            <PhoneOff className="w-4 h-4" /> {t("cancel")}
          </button>
        </div>
      )}

      {(state.phase === "connecting" || state.phase === "in-call") && (
        <div className="fixed inset-0 z-[200] bg-deep-navy flex flex-col">
          <div className="flex items-center justify-between px-6 py-4 text-white shrink-0">
            <div className="min-w-0">
              <p className="font-bold truncate">{state.call.peerName}</p>
              <p className="text-xs text-white/70">
                {state.phase === "in-call" ? <Timer since={state.since} /> : t("connecting")}
              </p>
            </div>
            <p className="text-[11px] font-bold text-primary-container uppercase tracking-widest">{t("videoCall")}</p>
          </div>

          <div className="relative flex-1 min-h-0">
            <StreamVideo stream={p.remoteStream} className="w-full h-full object-contain bg-black" />
            <StreamVideo
              stream={p.localStream}
              muted
              className="absolute bottom-4 right-4 w-40 sm:w-56 aspect-video object-cover rounded-xl border-2 border-primary-container/40 bg-black -scale-x-100"
            />
          </div>

          <div className="flex items-center justify-center gap-4 py-5 shrink-0">
            <button
              type="button"
              onClick={p.onToggleMic}
              aria-label={p.micOn ? t("micOff") : t("micOn")}
              className={`${roundBtn} ${p.micOn ? "bg-white/15 text-white" : "bg-white text-deep-navy"}`}
            >
              {p.micOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
            </button>
            <button
              type="button"
              onClick={p.onToggleCam}
              aria-label={p.camOn ? t("camOff") : t("camOn")}
              className={`${roundBtn} ${p.camOn ? "bg-white/15 text-white" : "bg-white text-deep-navy"}`}
            >
              {p.camOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
            </button>
            <button
              type="button"
              onClick={p.onHangUp}
              className="h-12 px-6 rounded-full bg-error text-white text-xs font-bold uppercase tracking-wide inline-flex items-center gap-2 active:scale-[0.97] transition-transform"
            >
              <PhoneOff className="w-5 h-5" /> {t("hangUp")}
            </button>
          </div>
        </div>
      )}

      {p.notice && (
        <div
          role="status"
          className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[210] px-4 py-2.5 rounded-xl bg-deep-navy text-white text-sm font-semibold shadow-lg"
        >
          {translateOr(t, `notice.${p.notice}`, p.notice)}
        </div>
      )}
    </>
  );
}
