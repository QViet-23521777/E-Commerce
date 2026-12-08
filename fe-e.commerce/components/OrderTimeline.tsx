"use client";

import type { ReactNode } from "react";
import { Check, Circle, Plane, Ship, Truck, Home } from "lucide-react";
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
        <ol className="mt-4">
          {tracking.legs.map((leg, i) => {
            const done = leg.status === "done";
            const current = leg.seq === currentSeq;
            const Icon = MODE_ICON[leg.mode];
            const isLast = i === tracking.legs.length - 1;
            const selected = selectedSeq === leg.seq;
            return (
              <li
                key={leg.seq}
                className={`flex gap-4 ${onSelectLeg ? "cursor-pointer rounded-lg -mx-2 px-2 hover:bg-surface-container" : ""} ${
                  selected ? "bg-surface-container" : ""
                }`}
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
                <div className="flex flex-col items-center">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center border-2 shrink-0 ${
                      done
                        ? "bg-deep-navy border-deep-navy"
                        : current
                          ? "bg-primary-container border-primary-container"
                          : "bg-surface-container border-outline-variant"
                    }`}
                  >
                    {done ? (
                      <Check className="w-3.5 h-3.5 text-primary-container" />
                    ) : current ? (
                      <Icon className="w-3.5 h-3.5 text-deep-navy" />
                    ) : (
                      <Circle className="w-3 h-3 text-outline" />
                    )}
                  </div>
                  {!isLast && (
                    <div
                      className={`w-0.5 my-1 ${done ? "bg-deep-navy" : "bg-outline-variant"}`}
                      style={{ minHeight: "1.5rem" }}
                    />
                  )}
                </div>
                <div className={isLast ? "" : "pb-4"}>
                  <p
                    className={`font-semibold text-sm ${
                      done || current ? "text-on-surface" : "text-on-surface-variant"
                    }`}
                  >
                    {leg.from} → {leg.to}
                    {current && (
                      <span className="ml-2 text-label-caps text-primary-container bg-deep-navy px-1.5 py-0.5 rounded">
                        Hiện tại
                      </span>
                    )}
                  </p>
                  <p className="text-xs mt-0.5 text-on-surface-variant">
                    {MODE_LABEL[leg.mode]}
                    {leg.arrivedAt
                      ? ` · Đến lúc ${fmt(leg.arrivedAt)}`
                      : leg.departedAt
                        ? ` · Xuất phát ${fmt(leg.departedAt)}`
                        : ""}
                  </p>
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
                  {ev.hubName && <span className="text-on-surface-variant"> · {ev.hubName}</span>}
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
