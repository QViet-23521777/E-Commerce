"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { createLocalTracks, Room, TrackEvent, type LocalTrack } from "livekit-client";
import LiveChat from "@/components/live/LiveChat";
import { useLiveRoom } from "@/components/live/useLiveRoom";
import {
  createLiveVoucher,
  endLive,
  getLive,
  pinProduct,
  startLive,
  unpin,
  viewersCount,
  type LiveSession,
} from "@/lib/live";
import {
  CAPTURE_720P,
  hasEndedTrack,
  recaptureDecision,
  shouldResetRecaptures,
  studioErrorText,
  studioFailure,
  type StudioFailure,
  uniqueByProductId,
  voucherPayload,
} from "@/lib/liveStudio";
import { translateOr } from "@/lib/i18nKeys";
import { getUser } from "@/lib/auth";
import { fetchSellerInventory, type InventoryItem } from "@/lib/seller";
import type { BackendProduct } from "@/lib/products";

type ApiErr = { status?: number; message?: string };
type Phase = "idle" | "starting" | "live" | "ended";

export default function StudioPage() {
  const t = useTranslations("shop.studio");
  const tCommon = useTranslations("common");
  const { id } = useParams<{ id: string }>();
  const [loaded, setLoaded] = useState<{ id: string; session: LiveSession | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    getLive(id)
      .then((session) => !cancelled && setLoaded({ id, session }))
      .catch(() => !cancelled && setLoaded({ id, session: null }));
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (!loaded || loaded.id !== id) return <p className="p-8 text-on-surface-variant">{tCommon("loading")}</p>;
  if (!loaded.session) return <p className="p-8 text-on-surface-variant">{t("notFound")}</p>;
  // useLiveRoom reads its seed only on mount, hence the key.
  return <Studio key={id} session={loaded.session} />;
}

function Studio({ session }: { session: LiveSession }) {
  const t = useTranslations("shop.studio");
  const tLive = useTranslations("live");
  const errText = (f: StudioFailure) => studioErrorText(f, (k) => translateOr(t, k, k));
  const id = session.id;
  const [phase, setPhase] = useState<Phase>(session.status === "ended" ? "ended" : "idle");
  // Rejoin the socket room once live: the server refuses a join while scheduled.
  const { state, apply, send, error: chatError, clearError } = useLiveRoom(
    id,
    {
      status: session.status,
      pinned: session.pinnedProduct,
      voucher: session.voucherCode,
      viewers: session.viewers,
    },
    phase === "live",
  );
  const [tracks, setTracks] = useState<LocalTrack[] | null>(null);
  const [error, setError] = useState<StudioFailure | null>(null);
  const roomRef = useRef<Room | null>(null);
  const previewRef = useRef<HTMLVideoElement>(null);
  const autoStarted = useRef(false);

  // Camera preview. Cleanup releases the tracks (unmount, replacement, end).
  const [captureKey, setCaptureKey] = useState(0);
  const phaseRef = useRef(phase);
  useEffect(() => {
    phaseRef.current = phase;
  });
  const recaptures = useRef(0);
  // Captures run one at a time: under StrictMode the effect runs twice, and two
  // overlapping captures (one being stopped while the other starts) could end
  // the kept track.
  const captureChain = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    if (phase === "ended") return;
    let cancelled = false;
    let got: LocalTrack[] = [];
    let aliveSince = 0;
    const onEnded = () => {
      // Ended on its own while this capture is current and we are not live: capture again.
      if (cancelled || phaseRef.current === "live") return;
      // Only a capture that stayed alive long enough clears the count, so a camera that dies at once cannot loop forever.
      if (shouldResetRecaptures(Date.now() - aliveSince)) recaptures.current = 0;
      if (recaptureDecision(recaptures.current++) === "retry") setCaptureKey((k) => k + 1);
      else setError({ key: "cameraFailed" });
    };
    captureChain.current = captureChain.current.then(async () => {
      if (cancelled) return;
      try {
        const t = await createLocalTracks(CAPTURE_720P);
        if (cancelled) {
          t.forEach((x) => x.stop());
          return;
        }
        got = t;
        aliveSince = Date.now();
        t.forEach((x) => x.on(TrackEvent.Ended, onEnded));
        setTracks(t);
      } catch {
        if (!cancelled) setError({ key: "cameraFailed" });
      }
    });
    return () => {
      cancelled = true;
      got.forEach((x) => x.stop());
      setTracks(null);
    };
    // phase only matters as "ended" or not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captureKey, phase === "ended"]);

  useEffect(() => {
    const el = previewRef.current;
    const video = tracks?.find((t) => t.kind === "video");
    if (!el || !video) return;
    video.attach(el);
    return () => {
      video.detach(el);
    };
  }, [tracks]);

  const stopAll = useCallback(() => {
    const room = roomRef.current;
    roomRef.current = null;
    // false: keep the preview tracks alive; the capture effect releases them.
    if (room) void room.disconnect(false);
  }, []);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopAll();
    };
  }, [stopAll]);

  const go = useCallback(async () => {
    if (!tracks) return;
    // Never publish a dead track: capture again and let the user (or the reload auto-start) retry.
    const recapture = () => {
      autoStarted.current = false;
      setError({ key: "cameraDropped" });
      setCaptureKey((k) => k + 1);
    };
    if (hasEndedTrack(tracks.map((t) => t.mediaStreamTrack))) return recapture();
    setPhase("starting");
    setError(null);
    try {
      const { token, url } = await startLive(id);
      if (!mounted.current) return;
      apply({ type: "started" }); // the session is live server-side even if connecting/publishing fails below
      const room = new Room();
      roomRef.current = room; // stored first so an unmount mid-connect can disconnect it
      await room.connect(url, token);
      if (!mounted.current) {
        void room.disconnect(false);
        return;
      }
      if (hasEndedTrack(tracks.map((t) => t.mediaStreamTrack))) {
        stopAll();
        setPhase("idle");
        return recapture();
      }
      for (const t of tracks) await room.localParticipant.publishTrack(t);
      if (!mounted.current) {
        void room.disconnect(false);
        return;
      }
      setPhase("live");
    } catch (e) {
      stopAll();
      if (!mounted.current) return;
      setPhase("idle");
      setError(studioFailure(e as ApiErr, "startFailed"));
    }
  }, [id, tracks, stopAll, apply]);

  // Reload while live: startLive hands out a fresh publisher token.
  useEffect(() => {
    if (session.status === "live" && tracks && !autoStarted.current) {
      autoStarted.current = true;
      void go();
    }
  }, [session.status, tracks, go]);

  async function finish() {
    setError(null);
    try {
      await endLive(id);
    } catch (e) {
      setError(studioFailure(e as ApiErr, "endFailed"));
      return;
    }
    stopAll();
    setPhase("ended");
  }

  // The session ended elsewhere (stale sweep, webhook).
  useEffect(() => {
    if (state.status === "ended" && phase !== "ended") {
      stopAll();
      setPhase("ended");
    }
  }, [state.status, phase, stopAll]);

  // While live, poll the server: an end the socket missed (e.g. dropped connection) still flips the studio.
  const liveNow = state.status === "live";
  useEffect(() => {
    if (!liveNow) return;
    const timer = setInterval(() => {
      getLive(id)
        .then((s) => {
          if (s.status === "ended") apply({ type: "ended" });
        })
        .catch(() => {});
    }, 30_000);
    return () => clearInterval(timer);
  }, [liveNow, id, apply]);

  useEffect(() => {
    if (phase !== "live") return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase]);

  const ended = phase === "ended";

  return (
    <div className="mx-auto w-full max-w-[1100px] p-6 lg:p-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-deep-navy">{session.title}</h1>
        <span className="text-sm font-bold text-on-surface-variant">{tLive("watching", { count: viewersCount(state.viewers) })}</span>
      </div>
      {error && <p className="mb-3 text-sm text-red-600">{errText(error)}</p>}
      {ended && <p className="mb-3 font-bold text-deep-navy">{t("ended")}</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <div className="aspect-video overflow-hidden rounded-xl border-2 border-deep-navy bg-black">
            {!ended && <video ref={previewRef} autoPlay muted playsInline className="h-full w-full object-contain" />}
          </div>
          {!ended && (
            <div className="flex gap-2">
              {(phase === "live" || state.status === "live") && (
                <button onClick={finish} className="rounded-xl bg-red-600 px-5 py-2 text-sm font-bold text-white">
                  {t("end")}
                </button>
              )}
              {phase !== "live" && (
                <>
                  <button
                    onClick={go}
                    disabled={!tracks || phase === "starting"}
                    className="rounded-xl bg-primary px-5 py-2 text-sm font-bold text-white disabled:opacity-40"
                  >
                    {t("start")}
                  </button>
                  <button
                    onClick={() => setCaptureKey((k) => k + 1)}
                    disabled={phase === "starting"}
                    className="rounded-xl border-2 border-deep-navy px-4 py-2 text-sm font-bold text-deep-navy disabled:opacity-40"
                  >
                    {t("reopenCamera")}
                  </button>
                </>
              )}
            </div>
          )}
          {!ended && <PinPanel
              sessionId={id}
              pinnedName={state.pinned?.name ?? null}
              onSession={(s) => apply({ type: "pinned", product: s.pinnedProduct })}
            />}
          {!ended && <VoucherPanel
              sessionId={id}
              code={state.voucher}
              onSession={(s) => apply({ type: "voucher", code: s.voucherCode })}
            />}
        </div>
        <LiveChat messages={state.messages} loggedIn onSend={send} serverError={phase === "live" ? chatError : null} onClearError={clearError} />
      </div>
    </div>
  );
}

function PinPanel({
  sessionId,
  pinnedName,
  onSession,
}: {
  sessionId: string;
  pinnedName: string | null;
  onSession: (s: LiveSession) => void;
}) {
  const t = useTranslations("shop.studio");
  const errText = (f: StudioFailure) => studioErrorText(f, (k) => translateOr(t, k, k));
  const [items, setItems] = useState<{ productId: string; name: string }[]>([]);
  const [pick, setPick] = useState("");
  const [error, setError] = useState<StudioFailure | null>(null);

  useEffect(() => {
    const u = getUser();
    if (!u?.userId) return;
    let alive = true;
    fetchSellerInventory(u.userId)
      .then((inv: InventoryItem[]) => {
        if (!alive) return;
        setItems(
          inv.flatMap((i) => {
            const p = typeof i.productId === "object" && i.productId ? (i.productId as BackendProduct) : null;
            const productId = p?._id ?? (typeof i.productId === "string" ? i.productId : "");
            return productId ? [{ productId, name: p?.name || i.name }] : [];
          }),
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  async function run(fn: () => Promise<LiveSession>) {
    setError(null);
    try {
      onSession(await fn());
    } catch (e) {
      const err = e as ApiErr;
      setError(err.status === 403 ? { key: "notYourProduct" } : studioFailure(err, "pinFailed"));
    }
  }

  return (
    <div className="rounded-xl border-2 border-deep-navy bg-white p-3">
      <p className="mb-2 text-sm font-bold text-deep-navy">{t("pinTitle")}</p>
      {pinnedName && (
        <div className="mb-2 flex items-center justify-between gap-2 text-sm">
          <span className="truncate font-semibold">{pinnedName}</span>
          <button onClick={() => run(() => unpin(sessionId))} className="shrink-0 text-xs font-bold text-red-600">
            {t("unpin")}
          </button>
        </div>
      )}
      <div className="flex gap-2">
        <select
          value={pick}
          onChange={(e) => setPick(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-outline-variant px-2 py-2 text-sm"
        >
          <option value="">{t("pickProduct")}</option>
          {uniqueByProductId(items).map((i) => (
            <option key={i.productId} value={i.productId}>
              {i.name}
            </option>
          ))}
        </select>
        <button
          disabled={!pick}
          onClick={() => run(() => pinProduct(sessionId, pick))}
          className="rounded-lg bg-deep-navy px-4 py-2 text-sm font-bold text-white disabled:opacity-40"
        >
          {t("pin")}
        </button>
      </div>
      {error && <p className="mt-2 text-xs text-red-600">{errText(error)}</p>}
    </div>
  );
}

function VoucherPanel({
  sessionId,
  code,
  onSession,
}: {
  sessionId: string;
  code: string | null;
  onSession: (s: LiveSession) => void;
}) {
  const t = useTranslations("shop.studio");
  const errText = (f: StudioFailure) => studioErrorText(f, (k) => translateOr(t, k, k));
  const [form, setForm] = useState({ type: "fixed", value: "", minOrder: "", usageLimit: "" });
  const [error, setError] = useState<StudioFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const payload = voucherPayload(form);
    if (!payload) {
      setError({ key: "voucherFailed" });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onSession(await createLiveVoucher(sessionId, payload));
    } catch (err) {
      setError(studioFailure(err as ApiErr, "voucherFailed"));
    } finally {
      setBusy(false);
    }
  }

  const input = "min-w-0 rounded-lg border border-outline-variant px-2 py-2 text-sm";
  return (
    <form onSubmit={submit} className="rounded-xl border-2 border-deep-navy bg-white p-3">
      <p className="mb-2 text-sm font-bold text-deep-navy">{t("voucherTitle")}</p>
      <div className="grid grid-cols-2 gap-2">
        <select value={form.type} onChange={set("type")} className={input}>
          <option value="fixed">{t("voucherFixed")}</option>
          <option value="percentage">{t("voucherPercent")}</option>
        </select>
        <input value={form.value} onChange={set("value")} inputMode="numeric" placeholder={t("voucherValue")} className={input} />
        <input value={form.minOrder} onChange={set("minOrder")} inputMode="numeric" placeholder={t("voucherMinOrder")} className={input} />
        <input value={form.usageLimit} onChange={set("usageLimit")} inputMode="numeric" placeholder={t("voucherUsageLimit")} className={input} />
      </div>
      <button
        type="submit"
        disabled={busy}
        className="mt-2 rounded-lg bg-deep-navy px-4 py-2 text-sm font-bold text-white disabled:opacity-40"
      >
        {t("voucherCreate")}
      </button>
      {error && <p className="mt-2 text-xs text-red-600">{errText(error)}</p>}
      {code && (
        <p className="mt-2 text-sm">
          {t("voucherCode")} <span className="font-mono font-bold">{code}</span>
        </p>
      )}
    </form>
  );
}
