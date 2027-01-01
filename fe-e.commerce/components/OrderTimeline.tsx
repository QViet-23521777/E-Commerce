"use client";

import type { ReactNode } from "react";
import { ArrowRight, Check, Circle, Plane, Ship, Truck, Home } from "lucide-react";
import { useTranslations } from "next-intl";
import { eventPlace } from "@/lib/eventPlace";
import { labelKey, type TrackingLeg, type TrackingView } from "@/lib/tracking";
import { placeText, translateOr } from "@/lib/i18nKeys";
import { useFormat } from "@/lib/useFormat";

const MODE_ICON: Record<TrackingLeg["mode"], typeof Truck> = {
  road: Truck,
  air: Plane,
  sea: Ship,
  last_mile: Home,
};

function validDate(iso?: string | null): iso is string {
  return !!iso && !Number.isNaN(new Date(iso).getTime());
}

export default function OrderTimeline({
  tracking,
  map,
  onSelectLeg,
  selectedSeq,
}: {
  tracking: TrackingView | null;
  /** Rendered above the legs, inside the same card. */
  map?: ReactNode;
  onSelectLeg?: (seq: number) => void;
  selectedSeq?: number | null;
}) {
  const t = useTranslations();
  const { date, dateTime } = useFormat();
  if (!tracking) return null;

  const currentSeq =
    tracking.legs.find((l) => l.status === "in_transit")?.seq ??
    tracking.legs.find((l) => l.status === "pending")?.seq;

  const events = [...tracking.events].sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
  );

  const underWay = tracking.status !== "delivered" && tracking.status !== "cancelled";
  const late = underWay && !!tracking.daysLate;
  // Reckoned at the last scan, so a parcel left waiting can outlive it.
  const etaPassed = validDate(tracking.eta) && validDate(tracking.promisedAt) && late && tracking.eta <= tracking.promisedAt;

  return (
    <div className="border-2 border-deep-navy rounded-xl p-6 bg-surface-container-lowest">
      <h2 className="font-semibold text-on-surface mb-1">{t("tracking.title")}</h2>
      {tracking.status === "in_customs" && (
        <p className="text-sm font-medium text-on-surface mb-1">{t("tracking.status.in_customs")}</p>
      )}
      {underWay && validDate(tracking.promisedAt) && (
        <p className="text-sm text-on-surface-variant">
          {t.rich("tracking.promised", {
            date: date(tracking.promisedAt),
            b: (chunks) => <span className="font-semibold text-on-surface">{chunks}</span>,
          })}
        </p>
      )}
      {late && (
        <p role="status" className="my-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {t("tracking.late", { count: tracking.daysLate ?? 0 })}
        </p>
      )}
      {tracking.eta && underWay && !etaPassed && !tracking.redelivery && (
        <p className="text-sm text-on-surface-variant mb-4">
          {t.rich("tracking.eta", {
            date: validDate(tracking.eta) ? date(tracking.eta) : "",
            b: (chunks) => <span className="font-semibold text-on-surface">{chunks}</span>,
          })}
        </p>
      )}

      {map && <div className="mt-4">{map}</div>}

      {tracking.legs.length > 0 && (
        <ol className="mt-5">
          {tracking.legs.map((leg, i) => {
            const done = leg.status === "done";
            const current = leg.seq === currentSeq;
            const Icon = MODE_ICON[leg.mode];
            const isLast = i === tracking.legs.length - 1;
            const selected = selectedSeq === leg.seq;
            const when = validDate(leg.arrivedAt)
              ? t("tracking.arrivedAt", { time: dateTime(leg.arrivedAt) })
              : validDate(leg.departedAt)
                ? t("tracking.departedAt", { time: dateTime(leg.departedAt) })
                : current
                  ? t("tracking.waitingDeparture")
                  : t("tracking.notStarted");
            return (
              <li key={leg.seq} className="flex gap-3">
                {/* The rail: dot plus the line down to the next leg, never covered by the row highlight. */}
                <div className="flex flex-col items-center pt-1" aria-hidden>
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                      done
                        ? "bg-deep-navy"
                        : current
                          ? "bg-primary-container ring-4 ring-primary-container/25"
                          : "bg-surface-container-lowest border-2 border-outline-variant"
                    }`}
                  >
                    {done ? (
                      <Check className="w-4 h-4 text-primary-container" strokeWidth={3} />
                    ) : current ? (
                      <Icon className="w-4 h-4 text-deep-navy" />
                    ) : (
                      <Circle className="w-2 h-2 fill-outline-variant text-outline-variant" />
                    )}
                  </div>
                  {!isLast && (
                    <div
                      className={`flex-1 min-h-4 ${
                        done ? "w-0.5 bg-deep-navy" : "w-0 border-l-2 border-dashed border-outline-variant"
                      }`}
                    />
                  )}
                </div>

                <div
                  className={`flex-1 min-w-0 mb-2 rounded-lg border-l-4 px-3 py-2.5 transition-colors ${
                    selected
                      ? "border-deep-navy bg-ice-blue/60"
                      : "border-transparent"
                  } ${onSelectLeg ? "cursor-pointer hover:bg-surface-container-low focus-visible:outline-2 focus-visible:outline-deep-navy" : ""}`}
                  onClick={onSelectLeg ? () => onSelectLeg(leg.seq) : undefined}
                  onKeyDown={
                    onSelectLeg
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onSelectLeg(leg.seq);
                          }
                        }
                      : undefined
                  }
                  role={onSelectLeg ? "button" : undefined}
                  tabIndex={onSelectLeg ? 0 : undefined}
                  aria-pressed={onSelectLeg ? selected : undefined}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p
                      className={`text-sm leading-snug ${
                        done || current ? "text-on-surface" : "text-on-surface-variant"
                      }`}
                    >
                      <span className="font-semibold">{placeText(t, leg.from)}</span>
                      <ArrowRight className="inline w-3.5 h-3.5 mx-1.5 -mt-0.5 text-outline" aria-label={t("tracking.to")} />
                      <span className="font-semibold">{placeText(t, leg.to)}</span>
                    </p>
                    {current && (
                      <span className="shrink-0 text-xs font-semibold text-deep-navy bg-primary-container px-2 py-0.5 rounded-full">
                        {t("tracking.current")}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-on-surface-variant">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-container px-2 py-0.5 font-medium text-on-surface">
                      <Icon className="w-3.5 h-3.5" />
                      {t(`tracking.vehicle.${leg.mode}`)}
                    </span>
                    <span>{when}</span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {events.length > 0 && (
        <div className="mt-6 pt-4 border-t border-outline-variant">
          <h3 className="text-sm font-semibold text-on-surface mb-3">{t("tracking.latestUpdates")}</h3>
          <ul className="space-y-3">
            {events.map((ev, i) => {
              const key = labelKey("event", ev.type);
              const place = eventPlace(ev);
              return (
                <li key={`${ev.occurredAt}-${ev.type}-${i}`} className="text-sm">
                  <p className="text-on-surface">
                    <span className="font-medium">{key ? translateOr(t, key, ev.type) : ev.type}</span>
                    {place && (
                      <span className="text-on-surface-variant"> · {t(place.key as Parameters<typeof t>[0], place.params)}</span>
                    )}
                  </p>
                  <p className="text-xs text-on-surface-variant">
                    {validDate(ev.occurredAt) ? dateTime(ev.occurredAt) : ""}
                    {ev.note ? ` · ${placeText(t, ev.note)}` : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
