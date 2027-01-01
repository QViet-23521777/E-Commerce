"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { answerOffer, errorNotice, fetchOffer, type OfferView, type Refusal } from "@/lib/dispatch";
import { noticeText, placeText, type Notice } from "@/lib/i18nKeys";
import { useFormat } from "@/lib/useFormat";
import { useSlotText } from "@/lib/useSlotText";
import { clock, remainingMs } from "@/lib/dispatchView";
import { isLoggedIn } from "@/lib/auth";
import { useSocketConnected, useSocketEvent } from "@/lib/socket";
import RefusalForm from "./RefusalForm";
import { chime, soundReady, unlockSound } from "./chime";

/** Fired on the window after the driver answered, so the page reloads at once. */
export const OFFER_ANSWERED = "shipper:offer-answered";

const POLL_MS = 15_000;
const CHIME_MS = 2_500;
const REFUSED_MS = 4_000;
/** A tap or key meant for something else must not answer an offer that just appeared. */
const SETTLE_MS = 700;

type Shown = { offer: OfferView; at: number };

/** The new-offer popup of the driver portal: what, from where to where, and how long is left. */
export default function OfferPopup() {
  const t = useTranslations();
  const slotText = useSlotText();
  const f = useFormat();
  const pathname = usePathname();
  const active = pathname !== "/shipper/login";
  const [shown, setShown] = useState<Shown | null>(null);
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  /** The offer they are about to decline, while they say why. */
  const [saying, setSaying] = useState<string | null>(null);
  const [refused, setRefused] = useState<Notice | null>(null);
  const [muted, setMuted] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const answering = useRef(false);
  const appearedAt = useRef(0);
  // Raised by every answer, so a look that started before it is ignored.
  const round = useRef(0);

  const look = useCallback(() => {
    if (!active || !isLoggedIn() || answering.current) return;
    const mine = round.current;
    fetchOffer()
      .then((offer) => {
        if (answering.current || mine !== round.current) return;
        // Measured afresh each time: the count may have changed, and a phone that slept lost time.
        setShown(offer ? { offer, at: performance.now() } : null);
      })
      .catch(() => {
        // Not a driver, or offline: the next poll tries again.
      });
  }, [active]);

  useSocketEvent("dispatch:changed", look);
  useSocketConnected(look);
  useEffect(() => {
    look();
    const timer = setInterval(look, POLL_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [look]);

  useEffect(() => {
    document.addEventListener("pointerdown", unlockSound);
    document.addEventListener("keydown", unlockSound);
    return () => {
      document.removeEventListener("pointerdown", unlockSound);
      document.removeEventListener("keydown", unlockSound);
    };
  }, []);

  const offerId = shown?.offer.id;
  useEffect(() => {
    if (!shown) return;
    const count = () => {
      const ms = remainingMs(shown.offer.expiresAt, shown.offer.serverNow, performance.now() - shown.at);
      setLeft(ms);
      setMuted(!soundReady());
      if (ms === 0 && !answering.current) setShown(null);
    };
    const first = setTimeout(count, 0);
    const timer = setInterval(count, 500);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [shown]);

  useEffect(() => {
    if (!offerId) return;
    appearedAt.current = performance.now();
    box.current?.focus();
    chime();
    const timer = setInterval(chime, CHIME_MS);
    return () => clearInterval(timer);
  }, [offerId]);

  const route = shown ? `${placeText(t, shown.offer.from)} → ${placeText(t, shown.offer.to)}` : "";
  useEffect(() => {
    if (!offerId || document.visibilityState === "visible") return;
    if (!("Notification" in window) || Notification.permission !== "granted") return; // i18n-ignore browser API name
    try {
      const n = new Notification(t("dispatch.offer.title"), { body: route, tag: offerId });
      n.onclick = () => {
        window.focus();
        n.close();
      };
      return () => n.close();
    } catch {
      // Chrome on Android refuses this call; the popup and the sound remain.
    }
  }, [offerId, route, t]);

  useEffect(() => {
    if (!refused) return;
    const timer = setTimeout(() => setRefused(null), REFUSED_MS);
    return () => clearTimeout(timer);
  }, [refused]);

  async function answer(how: "accept" | "decline", why?: Refusal) {
    if (!shown || answering.current || performance.now() - appearedAt.current < SETTLE_MS) return;
    answering.current = true;
    round.current++;
    setBusy(true);
    let settled = true;
    try {
      await answerOffer(shown.offer.id, how, why);
    } catch (e) {
      setRefused(errorNotice(e, "dispatch.offer.sendFailed"));
      // 409: the offer is gone. Anything else: it may still be theirs, so keep it up.
      settled = (e as { status?: number })?.status === 409;
    }
    answering.current = false;
    setBusy(false);
    if (!settled) return;
    setShown(null);
    window.dispatchEvent(new Event(OFFER_ANSWERED));
  }

  if (!active) return null;
  return (
    <>
      {refused && (
        <p
          role="status"
          className="fixed top-20 inset-x-4 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-[2100] text-sm font-semibold text-error bg-white border-2 border-error rounded-xl px-4 py-3 text-center"
        >
          {noticeText(t, refused)}
        </p>
      )}
      {shown && (
        <div className="fixed inset-0 z-[2050] bg-black/50 flex items-end sm:items-center justify-center p-4">
          <div
            ref={box}
            tabIndex={-1}
            role="alertdialog"
            aria-modal="true" // i18n-ignore ARIA token
            aria-labelledby="offer-title"
            aria-describedby="offer-route"
            className="w-full max-w-md bg-white rounded-2xl border-2 border-deep-navy overflow-hidden outline-none"
          >
            <div className="flex items-center justify-between px-5 py-3 bg-deep-navy">
              <h2 id="offer-title" className="font-bold text-orange-400">
                {t("dispatch.offer.title")}
              </h2>
              <span aria-label={t("dispatch.offer.timeLeft")} className="font-mono text-lg font-bold text-white tabular-nums">
                {clock(left)}
              </span>
            </div>
            <div className="p-5">
              <p id="offer-route" className="text-lg font-bold text-deep-navy">
                {route}
              </p>
              {shown.offer.helps && <p className="text-sm font-semibold text-on-surface mt-1">{t("dispatch.offer.helps", { hub: shown.offer.helps })}</p>}
              <p className="text-sm text-on-surface-variant mt-1">
                {[
                  t("dispatch.offer.count", { count: shown.offer.count }),
                  shown.offer.distanceKm !== null
                    ? t("dispatch.offer.distance", { km: f.number(shown.offer.distanceKm, { minFractionDigits: 1, maxFractionDigits: 1 }) })
                    : null,
                  ...shown.offer.addresses,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {(shown.offer.appointments ?? []).map((a) => (
                <p key={a.from} className="text-sm font-semibold text-on-surface mt-1">
                  {t("redelivery.offer", { count: a.count, slot: slotText(a.from) })}
                </p>
              ))}
              {shown.offer.legKind === "last_mile" && saying !== shown.offer.id && (
                <p className="text-xs text-on-surface-variant mt-2">{t("dispatch.offer.fullAddress")}</p>
              )}
              {muted && <p className="text-xs text-on-surface-variant mt-2">{t("dispatch.offer.unmute")}</p>}
              {saying === shown.offer.id ? (
                <div className="mt-5">
                  <RefusalForm offer={shown.offer} busy={busy} onSend={(why) => void answer("decline", why)} onBack={() => setSaying(null)} />
                </div>
              ) : (
              <div className="grid grid-cols-2 gap-3 mt-5">
                <button
                  onClick={() => {
                    // An older server takes no reasons and sends no areas.
                    if (shown.offer.areas) setSaying(shown.offer.id);
                    else void answer("decline");
                  }}
                  disabled={busy}
                  className="h-12 rounded-xl border-2 border-deep-navy/20 text-sm font-semibold text-deep-navy hover:border-deep-navy disabled:opacity-50"
                >
                  {t("dispatch.offer.decline")}
                </button>
                <button
                  onClick={() => void answer("accept")}
                  disabled={busy}
                  className="h-12 rounded-xl bg-primary-container text-deep-navy text-sm font-bold border-2 border-transparent hover:border-deep-navy focus-visible:border-deep-navy outline-none disabled:opacity-50"
                >
                  {busy ? t("dispatch.offer.sending") : t("dispatch.offer.accept")}
                </button>
              </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
