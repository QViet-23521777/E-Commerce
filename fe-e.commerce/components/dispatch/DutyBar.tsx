"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { errorNotice, sendDriverLocation, setDuty, type DriverCard } from "@/lib/dispatch";
import { noticeText, type Notice } from "@/lib/i18nKeys";
import { DriverLine, StateBadge } from "./DriverBits";
import { unlockSound } from "./chime";
import { CARD } from "./styles";

const LOCATE_MS = 30_000;

/** Who I am, whether I take work, and my position while I do. */
export default function DutyBar({ profile, onChange }: { profile: DriverCard; onChange: () => void }) {
  const t = useTranslations();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Notice | null>(null);
  const [noPosition, setNoPosition] = useState(false);
  const on = profile.onDuty;

  useEffect(() => {
    if (!on || !("geolocation" in navigator)) return;
    const send = () =>
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setNoPosition(false);
          const { latitude: lat, longitude: lng, accuracy } = pos.coords;
          sendDriverLocation({ lat, lng, accuracy }).catch(() => {});
        },
        (err) => setNoPosition(err.code === err.PERMISSION_DENIED),
        { enableHighAccuracy: true, maximumAge: 15_000, timeout: 20_000 },
      );
    send();
    const timer = setInterval(send, LOCATE_MS);
    return () => clearInterval(timer);
  }, [on]);

  async function toggle() {
    unlockSound();
    setBusy(true);
    setError(null);
    if (!on && "Notification" in window && Notification.permission === "default") { // i18n-ignore browser API name
      // Asked here, where the reason is plain; the answer changes nothing else.
      void Promise.resolve(Notification.requestPermission()).catch(() => {});
    }
    try {
      await setDuty(!on);
      onChange();
    } catch (e) {
      setError(errorNotice(e, "dispatch.duty.toggleFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={`${CARD} p-5 mb-6`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <DriverLine driver={profile} showTasks={false} />
        <div className="flex items-center gap-3">
          <StateBadge state={profile.state} />
          <button
            role="switch"
            aria-checked={on}
            onClick={() => void toggle()}
            disabled={busy}
            className="flex items-center gap-2 text-sm font-semibold text-deep-navy disabled:opacity-50"
          >
            <span className={`relative w-12 h-7 rounded-full transition-colors ${on ? "bg-orange-500" : "bg-slate-300"}`}>
              <span
                className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white transition-transform ${on ? "translate-x-5" : ""}`}
              />
            </span>
            {t("dispatch.duty.takeJobs")}
          </button>
        </div>
      </div>
      {!on && (
        <p className="text-xs text-on-surface-variant mt-3">
          {profile.held > 0
            ? t("dispatch.duty.offHeld")
            : t("dispatch.duty.offIdle")}
        </p>
      )}
      {on && noPosition && <p className="text-xs text-on-surface-variant mt-3">{t("dispatch.duty.noPosition")}</p>}
      {error && <p className="text-sm text-error mt-3">{noticeText(t, error)}</p>}
    </section>
  );
}
