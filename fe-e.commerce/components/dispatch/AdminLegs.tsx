"use client";

import type { OpenLeg } from "@/lib/dispatch";
import { shortOrderId } from "@/lib/hubList";
import { when } from "./DriverBits";
import { CARD } from "./styles";

const MODE: Record<string, string> = { road: "Đường bộ", air: "Máy bay", sea: "Tàu biển", last_mile: "Giao tới khách" };

const carrierOf = (l: OpenLeg): string => {
  if (l.driver) return [l.driver.code, l.driver.plate].filter(Boolean).join(" · ");
  return [l.company, l.ref].filter(Boolean).join(" · ") || "Chưa có";
};

/** Where each open parcel is going now, and with whom. */
export default function AdminLegs({ legs }: { legs: OpenLeg[] }) {
  return (
    <section className={CARD}>
      <h2 className="p-5 border-b border-outline-variant font-semibold text-on-surface">Hàng đang đi</h2>
      {legs.length === 0 ? (
        <p className="p-5 text-sm text-on-surface-variant">Không có đơn nào đang vận chuyển.</p>
      ) : (
        <div className="overflow-auto max-h-[460px]">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-on-surface-variant border-b border-outline-variant">
                <th className="p-3">Đơn</th>
                <th className="p-3">Từ → tới</th>
                <th className="p-3">Cách đi</th>
                <th className="p-3">Người chở</th>
                <th className="p-3">Trạng thái</th>
              </tr>
            </thead>
            <tbody>
              {legs.map((l) => (
                <tr key={l.orderId} className="border-b border-outline-variant last:border-0">
                  <td className="p-3 font-mono font-bold text-deep-navy" title={l.orderId}>
                    {shortOrderId(l.orderId)}
                  </td>
                  <td className="p-3">
                    {l.from} → {l.to}
                  </td>
                  <td className="p-3 whitespace-nowrap">{MODE[l.mode] ?? l.mode}</td>
                  <td className="p-3">{carrierOf(l)}</td>
                  <td className="p-3 whitespace-nowrap">
                    {l.status === "in_transit" ? `Đang đi${l.eta ? `, dự kiến ${when(l.eta)}` : ""}` : "Chờ khởi hành"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
