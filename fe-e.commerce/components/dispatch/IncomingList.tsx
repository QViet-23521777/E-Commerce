"use client";

import type { Incoming } from "@/lib/dispatch";
import { when } from "./DriverBits";
import { CARD } from "./styles";

/** Loads on their way to this hub: who or what brings them, from where, and when. */
export default function IncomingList({ incoming }: { incoming: Incoming[] }) {
  return (
    <section className={CARD}>
      <h2 className="p-5 border-b border-outline-variant font-semibold text-on-surface">Sắp tới kho mình</h2>
      {incoming.length === 0 ? (
        <p className="p-5 text-sm text-on-surface-variant">Chưa có chuyến nào đang tới.</p>
      ) : (
        <ul className="divide-y divide-outline-variant max-h-[320px] overflow-y-auto">
          {incoming.map((i, n) => (
            <li key={n} className="px-5 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-on-surface">
                  {i.driver
                    ? `${i.driver.code} · ${i.driver.name ?? "Chưa rõ tên"}`
                    : [i.company, i.ref].filter(Boolean).join(" · ") || "Chưa ghi người chở"}
                </p>
                {i.driver && (
                  <p className="text-xs text-on-surface-variant">
                    {[i.driver.vehicleType, i.driver.plate ?? "Chưa có biển số"].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
              <p className="text-xs text-on-surface-variant">
                Từ {i.from} · {i.count} kiện · {i.eta ? `dự kiến ${when(i.eta)}` : "chưa xuất phát"}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
