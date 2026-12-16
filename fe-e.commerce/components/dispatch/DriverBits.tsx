"use client";

import { KIND_LABEL, type DriverCard, type LogEntry } from "@/lib/dispatch";
import { logText, stateLabel, taskText, type DriverState } from "@/lib/dispatchView";

// Small pieces shared by the hub, driver and admin screens.

const TONE: Record<DriverState, string> = {
  free: "bg-emerald-50 text-emerald-800 border-emerald-200",
  busy: "bg-amber-50 text-amber-800 border-amber-200",
  off: "bg-slate-50 text-slate-600 border-slate-200",
};

export function StateBadge({ state }: { state: DriverState }) {
  return (
    <span className={`inline-block px-2 py-0.5 rounded-full border text-[11px] font-semibold ${TONE[state]}`}>
      {stateLabel(state)}
    </span>
  );
}

/** Code, name, vehicle and plate of a driver, with what they are carrying. */
export function DriverLine({ driver, showTasks = true }: { driver: DriverCard; showTasks?: boolean }) {
  const tasks = showTasks ? taskText(driver.tasks) : "";
  return (
    <div className="min-w-0">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="font-mono font-bold text-deep-navy">{driver.code}</span>
        <span className="font-semibold text-on-surface capitalize">{driver.name ?? "Chưa rõ tên"}</span>
        {driver.sample && (
          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">Mẫu</span>
        )}
      </p>
      <p className="text-xs text-on-surface-variant mt-0.5">
        {[
          driver.vehicleType || KIND_LABEL[driver.kind],
          driver.plate ?? "Chưa có biển số",
          `đang giữ ${driver.held}/${driver.capacity} kiện`,
        ].join(" · ")}
      </p>
      {tasks && <p className="text-xs text-on-surface-variant mt-0.5">{tasks}</p>}
    </div>
  );
}

export const when = (iso: string): string =>
  new Date(iso).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });

export function LogList({ entries, showHub = false }: { entries: LogEntry[]; showHub?: boolean }) {
  if (entries.length === 0) return <p className="text-sm text-on-surface-variant">Chưa có cập nhật nào.</p>;
  return (
    <ul className="space-y-2">
      {entries.map((e) => (
        <li key={e.id} className="text-sm">
          <span className="text-on-surface">{logText(e)}</span>{" "}
          <span className="text-xs text-on-surface-variant whitespace-nowrap">
            {showHub ? `${e.hubName} · ` : ""}
            {when(e.at)}
          </span>
        </li>
      ))}
    </ul>
  );
}
