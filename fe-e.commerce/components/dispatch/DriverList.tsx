"use client";

import { useState } from "react";
import type { DriverCard } from "@/lib/dispatch";
import { stateLabel, type DriverState } from "@/lib/dispatchView";
import { DriverLine, StateBadge } from "./DriverBits";
import { CARD, PRIMARY, SECONDARY, chip } from "./styles";

const FILTERS: (DriverState | "all")[] = ["all", "free", "busy", "off"];

/** The hub's drivers: who is free, who carries what, and where to. */
export default function DriverList({
  drivers,
  canAssign,
  onAssign,
  onLog,
}: {
  drivers: DriverCard[];
  /** Parcels that can go together are selected below. */
  canAssign: boolean;
  onAssign: (driver: DriverCard) => void;
  onLog: (driver: DriverCard) => void;
}) {
  const [filter, setFilter] = useState<DriverState | "all">("all");
  const shown = filter === "all" ? drivers : drivers.filter((d) => d.state === filter);
  const count = (f: DriverState | "all") => (f === "all" ? drivers.length : drivers.filter((d) => d.state === f).length);

  return (
    <section className={CARD}>
      <div className="p-5 border-b border-outline-variant">
        <h2 className="font-semibold text-on-surface mb-3">Người chở của kho</h2>
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f} className={chip(filter === f)}>
              {f === "all" ? "Tất cả" : stateLabel(f)} {count(f)}
            </button>
          ))}
        </div>
      </div>
      {drivers.length === 0 ? (
        <p className="p-5 text-sm text-on-surface-variant">Kho chưa có người chở, hãy nhờ admin thêm.</p>
      ) : shown.length === 0 ? (
        <p className="p-5 text-sm text-on-surface-variant">Không có ai ở trạng thái này.</p>
      ) : (
        <ul className="divide-y divide-outline-variant max-h-[420px] overflow-y-auto">
          {shown.map((d) => (
            <li key={d.userId} className="px-5 py-3 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-[220px]">
                <DriverLine driver={d} />
              </div>
              <StateBadge state={d.state} />
              <div className="flex gap-1.5">
                <button onClick={() => onLog(d)} className={SECONDARY}>
                  Xem tin
                </button>
                <button
                  onClick={() => onAssign(d)}
                  disabled={!canAssign || !d.onDuty}
                  title={!d.onDuty ? "Người này đang nghỉ" : canAssign ? undefined : "Chọn kiện hàng ở danh sách bên dưới trước"}
                  className={PRIMARY}
                >
                  Giao đơn
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
