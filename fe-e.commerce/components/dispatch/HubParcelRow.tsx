"use client";

import { User } from "lucide-react";
import { parcelActions } from "@/lib/dispatchView";
import { shortOrderId } from "@/lib/hubList";
import { SCAN_LABEL, type HubShipment, type ScanType } from "@/lib/tracking";
import { PRIMARY, SECONDARY } from "./styles";

export const STATUS_LABEL: Record<string, string> = {
  created: "Chờ lấy hàng",
  picked_up: "Đã lấy hàng",
  in_transit: "Đang vận chuyển",
  in_customs: "Đang thông quan",
  at_hub: "Tại kho",
  out_for_delivery: "Đang giao",
  delivered: "Đã giao",
  cancelled: "Đã hủy",
};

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
  ...on
}: {
  parcel: HubShipment;
  selected: boolean;
  busy: boolean;
  /** Who is being asked and how long they have left, while an offer is open. */
  asking: string | null;
  /** This hub; only the one a flight or ship leaves from notes its details. */
  hubName: string;
} & ParcelHandlers) {
  const can = parcelActions(s);
  const nothing = !can.dispatch && !can.handOver && can.scans.length === 0;
  const d = s.dispatch;
  const searching = d?.status === "offering" || d?.status === "waiting";
  const note =
    d?.status === "waiting"
      ? "Chưa có ai nhận, đang chờ người rảnh"
      : asking
        ? `Đang hỏi ${asking}`
        : s.carrier
          ? `Người chở: ${[s.carrier.code ?? "không còn ở kho nào", s.carrier.plate].filter(Boolean).join(" · ")}`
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
        aria-label={`Chọn ${shortOrderId(s.orderId)}`}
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
            {STATUS_LABEL[s.status] ?? s.status}
          </span>
        </div>
        {s.nextLeg && (
          <p className="text-xs font-semibold text-on-surface mt-0.5">
            {s.nextLeg.from} → {s.nextLeg.to}
          </p>
        )}
        <p className="text-xs text-on-surface-variant mt-0.5 flex items-center gap-1">
          <User className="w-3 h-3 shrink-0" />
          {[s.recipient, s.address].filter(Boolean).join(" · ") || "Chưa có thông tin người nhận"}
        </p>
        {note && <p className="text-xs text-violet-700 mt-0.5 tabular-nums">{note}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {searching && (
          <>
            <button onClick={on.onRetry} disabled={busy} className={SECONDARY}>
              Gửi lại
            </button>
            <button onClick={on.onCancel} disabled={busy} className={SECONDARY}>
              Huỷ
            </button>
          </>
        )}
        {can.dispatch && (
          <button onClick={on.onDispatch} disabled={busy} className={PRIMARY}>
            Giao đơn
          </button>
        )}
        {can.handOver && (
          <>
            <button onClick={on.onCancel} disabled={busy} className={SECONDARY}>
              Lấy lại
            </button>
            <button onClick={on.onHandOver} disabled={busy} className={PRIMARY}>
              {s.status === "created" ? "Đã lấy hàng" : "Bàn giao"}
            </button>
          </>
        )}
        {s.transport && s.nextLeg?.from === hubName && (
          <button onClick={on.onNoteTransport} disabled={busy} className={SECONDARY}>
            {s.nextLeg?.mode === "sea" ? "Ghi chuyến tàu" : "Ghi chuyến bay"}
          </button>
        )}
        {can.scans.map((a) => (
          <button key={a} onClick={() => on.onScan(a)} disabled={busy} className={PRIMARY}>
            {SCAN_LABEL[a]}
          </button>
        ))}
        {nothing && !searching && (
          <span className="text-xs text-on-surface-variant">
            {s.status === "out_for_delivery" ? "Chờ shipper xác nhận" : "Chờ kho khác"}
          </span>
        )}
      </div>
    </li>
  );
}
