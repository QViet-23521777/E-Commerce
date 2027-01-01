"use client";

import type { ReactNode } from "react";
import { User } from "lucide-react";
import { useTranslations } from "next-intl";
import { parcelActions } from "@/lib/dispatchView";
import { shortOrderId } from "@/lib/orderCode";
import { placeText, translateOr } from "@/lib/i18nKeys";
import { needsHub } from "@/lib/redelivery";
import { useSlotText } from "@/lib/useSlotText";
import type { HubShipment, ScanType } from "@/lib/tracking";
import { PRIMARY, SECONDARY } from "./styles";

const STATUS_TONE: Record<string, string> = {
  created: "bg-amber-50 text-amber-800 border-amber-200",
  picked_up: "bg-sky-50 text-sky-800 border-sky-200",
  in_transit: "bg-slate-50 text-slate-700 border-slate-200",
  in_customs: "bg-violet-50 text-violet-800 border-violet-200",
  at_hub: "bg-cyan-50 text-cyan-800 border-cyan-200",
  out_for_delivery: "bg-emerald-50 text-emerald-800 border-emerald-200",
};

export type ParcelHandlers = {
  onToggle: () => void;
  onDispatch: () => void;
  onHandOver: () => void;
  onScan: (type: ScanType) => void;
  onNoteTransport: () => void;
  onCancel: () => void;
  onRetry: () => void;
};

/** One parcel on the hub's list: where it goes next, who has it, and what can be done. */
export default function HubParcelRow({
  parcel: s,
  selected,
  busy,
  asking,
  hubName,
  hint,
  extra,
  ...on
}: {
  parcel: HubShipment;
  selected: boolean;
  busy: boolean;
  /** Who is being asked and how long they have left, while an offer is open. */
  asking: string | null;
  /** This hub; only the one a flight or ship leaves from notes its details. */
  hubName: string;
  /** What to do about it, and more buttons, where the assistant points at this parcel. */
  hint?: string;
  extra?: ReactNode;
} & ParcelHandlers) {
  const t = useTranslations();
  const slotText = useSlotText();
  const can = parcelActions(s);
  const nothing = !can.dispatch && !can.handOver && can.scans.length === 0;
  const d = s.dispatch;
  const searching = d?.status === "offering" || d?.status === "waiting";
  const note =
    d?.status === "waiting"
      ? t("hub.row.waitingNoOne")
      : asking
        ? t("hub.row.asking", { who: asking })
        : s.carrier
          ? t("hub.row.carrier", { who: [s.carrier.code ?? t("hub.row.carrierGone"), s.carrier.plate].filter(Boolean).join(" · ") })
          : s.transport && (s.transport.company || s.transport.ref)
            ? [s.transport.company, s.transport.ref].filter(Boolean).join(" · ")
            : null;
  return (
    <li className={`px-5 py-3 flex flex-wrap items-center gap-3 ${selected ? "bg-cyan-50/60" : ""}`}>
      <input
        type="checkbox"
        checked={selected}
        onChange={on.onToggle}
        disabled={nothing}
        aria-label={t("hub.row.select", { id: shortOrderId(s.orderId) })}
        className="w-4 h-4 accent-deep-navy disabled:opacity-30"
      />
      <div className="flex-1 min-w-[220px]">
        <div className="flex flex-wrap items-center gap-2">
          <span title={s.orderId} className="text-sm font-mono font-bold text-deep-navy">
            {shortOrderId(s.orderId)}
          </span>
          <span
            className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${STATUS_TONE[s.status] ?? "bg-slate-50 text-slate-700 border-slate-200"}`}
          >
            {translateOr(t, `tracking.status.${s.status}`, s.status)}
          </span>
          {!!s.daysLate && (
            <span className="px-2 py-0.5 rounded-full border text-[11px] font-semibold bg-red-50 text-red-800 border-red-200">
              {t("hub.row.late", { count: s.daysLate })}
            </span>
          )}
          {!!s.attempts && (
            <span className="px-2 py-0.5 rounded-full border text-[11px] font-semibold bg-amber-50 text-amber-800 border-amber-200">
              {t("hub.row.failed", { count: s.attempts })}
            </span>
          )}
        </div>
        {s.nextLeg && (
          <p className="text-xs font-semibold text-on-surface mt-0.5">
            {placeText(t, s.nextLeg.from)} → {placeText(t, s.nextLeg.to)}
          </p>
        )}
        <p className="text-xs text-on-surface-variant mt-0.5 flex items-center gap-1">
          <User className="w-3 h-3 shrink-0" />
          {[s.recipient, s.address].filter(Boolean).join(" · ") || t("hub.row.noRecipient")}
        </p>
        {s.redeliver && (
          <p className="text-xs font-semibold text-on-surface mt-0.5">
            {t("redelivery.appointment", { slot: slotText(s.redeliver.from) })}
          </p>
        )}
        {!hint && needsHub(s) && <p className="text-xs font-medium text-red-800 mt-0.5">{t("hub.row.needsHub")}</p>}
        {hint && <p className="text-xs font-medium text-red-800 mt-0.5">{hint}</p>}
        {note && <p className="text-xs text-violet-700 mt-0.5 tabular-nums">{note}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {extra}
        {searching && (
          <>
            <button onClick={on.onRetry} disabled={busy} className={SECONDARY}>
              {t("hub.row.resend")}
            </button>
            <button onClick={on.onCancel} disabled={busy} className={SECONDARY}>
              {t("common.cancel")}
            </button>
          </>
        )}
        {can.dispatch && (
          <button onClick={on.onDispatch} disabled={busy} className={PRIMARY}>
            {t("hub.row.assign")}
          </button>
        )}
        {can.handOver && (
          <>
            <button onClick={on.onCancel} disabled={busy} className={SECONDARY}>
              {t("hub.row.takeBack")}
            </button>
            <button onClick={on.onHandOver} disabled={busy} className={PRIMARY}>
              {s.status === "created" ? t("tracking.event.picked_up") : t("hub.row.handOver")}
            </button>
          </>
        )}
        {s.transport && s.nextLeg?.from === hubName && (
          <button onClick={on.onNoteTransport} disabled={busy} className={SECONDARY}>
            {s.nextLeg?.mode === "sea" ? t("hub.row.noteSea") : t("hub.row.noteAir")}
          </button>
        )}
        {can.scans.map((a) => (
          <button key={a} onClick={() => on.onScan(a)} disabled={busy} className={PRIMARY}>
            {translateOr(t, `tracking.event.${a}`, a)}
          </button>
        ))}
        {nothing && !searching && (
          <span className="text-xs text-on-surface-variant">
            {s.status === "out_for_delivery" ? t("hub.row.waitShipper") : t("hub.row.waitHub")}
          </span>
        )}
      </div>
    </li>
  );
}
