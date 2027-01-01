"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarClock } from "lucide-react";
import { useTranslations } from "next-intl";
import { errorNotice } from "@/lib/dispatch";
import { noticeText, type Notice } from "@/lib/i18nKeys";
import { slotDays, slotPart } from "@/lib/redelivery";
import { chooseRedelivery, type TrackingView } from "@/lib/tracking";
import { useFormat } from "@/lib/useFormat";
import { useSlotText } from "@/lib/useSlotText";

/** After a failed delivery: when the parcel comes again, and the buyer's choice of that. */
export default function Redelivery({
  view,
  onChosen,
  onStale,
}: {
  view: TrackingView;
  onChosen: (view: TrackingView) => void;
  /** What is on screen may no longer be true. */
  onStale: () => void;
}) {
  const t = useTranslations();
  const f = useFormat();
  const slotText = useSlotText();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<Notice | null>(null);
  const r = view.redelivery;

  // Nobody announces that a time is over.
  const stale = useRef(onStale);
  useEffect(() => {
    stale.current = onStale;
  }, [onStale]);
  const ends = r?.state === "booked" ? r.to : null;
  useEffect(() => {
    if (!ends) return;
    const timer = setTimeout(() => stale.current(), Math.max(0, new Date(ends).getTime() - Date.now()) + 1_000);
    return () => clearTimeout(timer);
  }, [ends]);

  if (!r) return null;

  async function choose(from: string) {
    setBusy(from);
    setError(null);
    try {
      onChosen(await chooseRedelivery(view.orderId, from));
      setOpen(false);
    } catch (e) {
      setError(errorNotice(e, "redelivery.failed"));
      onStale();
    }
    setBusy(null);
  }

  const when = r.from ? slotText(r.from) : "";
  const title = {
    choose: t("redelivery.choose"),
    booked: t("redelivery.booked", { slot: when }),
    searching: t("redelivery.searching"),
    accepted: t("redelivery.accepted"),
    contact: t("redelivery.contact"),
  }[r.state];
  const hint = {
    choose: when ? t("redelivery.missed", { slot: when }) : t("redelivery.chooseHint"),
    booked: [
      r.from && r.to && t("redelivery.hours", { from: f.time(r.from), to: f.time(r.to) }),
      r.by === "system" && t("redelivery.bySystem"),
    ]
      .filter(Boolean)
      .join(" "),
    searching: t("redelivery.searchingHint", { slot: when }),
    accepted: when && t("redelivery.booked", { slot: when }),
    contact: t("redelivery.contactHint"),
  }[r.state];
  const canChange = r.slots.length > 0 && r.state !== "choose";
  const picking = r.slots.length > 0 && (r.state === "choose" || open);

  return (
    <section aria-labelledby="redelivery-title" className="border-2 border-deep-navy rounded-xl p-6 bg-surface-container-lowest">
      <div className="flex items-start gap-3">
        <CalendarClock aria-hidden className="w-5 h-5 shrink-0 mt-0.5" />
        <div role="status" className="min-w-0 flex-1">
          <h2 id="redelivery-title" className="font-semibold text-on-surface">
            {/* A seller sees that the buyer has yet to choose, not a call to do it. */}
            {r.state === "choose" && r.slots.length === 0 ? t("redelivery.waitingBuyer") : title}
          </h2>
          {hint && !(r.state === "choose" && r.slots.length === 0) && (
            <p className="text-sm text-on-surface-variant mt-0.5">{hint}</p>
          )}
        </div>
        {canChange && !open && (
          <button
            onClick={() => setOpen(true)}
            className="shrink-0 px-3 py-1.5 rounded-lg border-2 border-deep-navy/20 text-sm font-semibold text-deep-navy hover:border-deep-navy"
          >
            {t("redelivery.change")}
          </button>
        )}
      </div>
      {picking && (
        <div className="mt-4 space-y-4">
          {slotDays(r.slots).map((day) => (
            <div key={day[0].from}>
              <p className="text-sm font-semibold text-on-surface mb-1.5">{f.day(day[0].from)}</p>
              <div className="grid grid-cols-3 gap-2">
                {day.map((s) => {
                  const chosen = s.from === r.from;
                  return (
                    <button
                      key={s.from}
                      onClick={() => void choose(s.from)}
                      disabled={busy !== null || chosen}
                      aria-pressed={chosen}
                      aria-label={`${slotText(s.from)}, ${f.time(s.from)} – ${f.time(s.to)}`}
                      className={`rounded-lg border-2 px-1 py-2 text-center ${
                        chosen
                          ? "border-deep-navy bg-primary-container"
                          : "border-deep-navy/20 hover:border-deep-navy disabled:opacity-50"
                      }`}
                    >
                      <span className="block text-sm font-bold text-deep-navy">
                        {busy === s.from ? t("redelivery.saving") : t(`redelivery.part.${slotPart(s.from)}`)}
                      </span>
                      <span className="block text-xs text-on-surface-variant tabular-nums">
                        {f.time(s.from)} – {f.time(s.to)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-error">
          {noticeText(t, error)}
        </p>
      )}
    </section>
  );
}
