"use client";

import type { ReactNode } from "react";
import { ArrowRight, Check, Circle, Plane, Ship, Truck, Home } from "lucide-react";
import { eventPlace } from "@/lib/eventPlace";
import { SCAN_LABEL, STATUS_LABEL, type TrackingLeg, type TrackingView } from "@/lib/tracking";

const MODE_LABEL: Record<TrackingLeg["mode"], string> = {
  road: "Đường bộ",
  air: "Đường hàng không",
  sea: "Đường biển",
  last_mile: "Giao tận nơi",
};

const MODE_ICON: Record<TrackingLeg["mode"], typeof Truck> = {
  road: Truck,
  air: Plane,
  sea: Ship,
  last_mile: Home,
};

function fmt(iso?: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

/** "02:11, 09/12" — time first, since legs of one order mostly share a day. */
function fmtTime(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}, ${p(d.getDate())}/${p(d.getMonth() + 1)}`;
}

function fmtDay(iso?: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return "";
  }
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
  if (!tracking) return null;

  const currentSeq =
    tracking.legs.find((l) => l.status === "in_transit")?.seq ??
    tracking.legs.find((l) => l.status === "pending")?.seq;

  const events = [...tracking.events].sort(
    (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
  );

  return (
    <div className="border-2 border-deep-navy rounded-xl p-6 bg-surface-container-lowest">
      <h2 className="font-semibold text-on-surface mb-1">Hành trình đơn hàng</h2>
      {tracking.status === "in_customs" && (
        <p className="text-sm font-medium text-on-surface mb-1">{STATUS_LABEL.in_customs}</p>
      )}
      {tracking.eta && tracking.status !== "delivered" && tracking.status !== "cancelled" && (
        <p className="text-sm text-on-surface-variant mb-4">
          Dự kiến giao: <span className="font-semibold text-on-surface">{fmtDay(tracking.eta)}</span>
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
            const when = leg.arrivedAt
              ? `Đã đến ${fmtTime(leg.arrivedAt)}`
              : leg.departedAt
                ? `Xuất phát ${fmtTime(leg.departedAt)}`
                : current
                  ? "Đang chờ xuất phát"
                  : "Chưa bắt đầu";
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
                      <span className="font-semibold">{leg.from}</span>
                      <ArrowRight className="inline w-3.5 h-3.5 mx-1.5 -mt-0.5 text-outline" aria-label="đến" />
                      <span className="font-semibold">{leg.to}</span>
                    </p>
                    {current && (
                      <span className="shrink-0 text-xs font-semibold text-deep-navy bg-primary-container px-2 py-0.5 rounded-full">
                        Hiện tại
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-on-surface-variant">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-container px-2 py-0.5 font-medium text-on-surface">
                      <Icon className="w-3.5 h-3.5" />
                      {MODE_LABEL[leg.mode]}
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
          <h3 className="text-sm font-semibold text-on-surface mb-3">Cập nhật mới nhất</h3>
          <ul className="space-y-3">
            {events.map((ev, i) => (
              <li key={`${ev.occurredAt}-${ev.type}-${i}`} className="text-sm">
                <p className="text-on-surface">
                  <span className="font-medium">{SCAN_LABEL[ev.type] ?? ev.type}</span>
                  {eventPlace(ev) && <span className="text-on-surface-variant"> · {eventPlace(ev)}</span>}
                </p>
                <p className="text-xs text-on-surface-variant">
                  {fmt(ev.occurredAt)}
                  {ev.note ? ` · ${ev.note}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
