"use client";

import { useState } from "react";
import { failureText, inParts, reportParcels, type DriverParcel } from "@/lib/dispatch";
import { groupParcels } from "@/lib/dispatchView";
import { shortOrderId } from "@/lib/hubList";
import { CARD, PRIMARY } from "./styles";

const LABEL = { picked_up: "Đã lấy hàng", arrived: "Đã tới kho" } as const;

/** Loads waiting to be handed over and loads on the road between hubs; deliveries to buyers have their own list. */
export default function ParcelList({ parcels, onChange }: { parcels: DriverParcel[]; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const waiting = parcels.filter((p) => !p.handedOver);
  const moving = parcels.filter((p) => p.handedOver && p.legKind !== "last_mile");

  async function report(action: "picked_up" | "arrived", orderIds: string[]) {
    setBusy(true);
    setError("");
    const r = await inParts(orderIds, (part) => reportParcels(action, part));
    if (r.failed.length > 0) setError(failureText(r.failed));
    setBusy(false);
    onChange();
  }

  const section = (title: string, list: DriverParcel[], empty: string) => (
    <div>
      <h3 className="text-sm font-semibold text-on-surface mb-2">
        {title} ({list.length})
      </h3>
      {list.length === 0 ? (
        <p className="text-sm text-on-surface-variant">{empty}</p>
      ) : (
        <ul className="space-y-3">
          {groupParcels(list).map((r) => {
            const action = r.parcels[0].actions[0];
            return (
              <li key={r.key} className="rounded-xl border-2 border-deep-navy/15 p-3">
                <p className="text-sm font-semibold text-deep-navy">
                  {r.from} → {r.to}
                </p>
                {r.address && <p className="text-xs text-on-surface mt-0.5">{r.address}</p>}
                <ul className="mt-1 max-h-40 overflow-y-auto text-xs text-on-surface-variant space-y-0.5">
                  {r.parcels.map((p) => (
                    <li key={p.orderId}>
                      <span className="font-mono">{shortOrderId(p.orderId)}</span>
                    </li>
                  ))}
                </ul>
                {action ? (
                  <button
                    onClick={() =>
                      void report(
                        action,
                        r.parcels.map((p) => p.orderId),
                      )
                    }
                    disabled={busy}
                    className={`${PRIMARY} mt-3`}
                  >
                    {LABEL[action]} ({r.parcels.length} kiện)
                  </button>
                ) : (
                  <p className="text-xs text-on-surface-variant mt-2">Tới kho nhận hàng, nhân viên kho sẽ bàn giao.</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  return (
    <section className={`${CARD} p-5 space-y-5`}>
      <h2 className="font-semibold text-on-surface">Hàng tôi đã nhận</h2>
      {section("Chờ lấy", waiting, "Không có kiện nào chờ lấy.")}
      {section("Đang chở giữa các kho", moving, "Không có kiện nào trên đường.")}
      {error && <p className="text-sm text-error">{error}</p>}
    </section>
  );
}
