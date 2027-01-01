"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { inParts, reportParcels, type DriverParcel } from "@/lib/dispatch";
import { groupParcels } from "@/lib/dispatchView";
import { shortOrderId } from "@/lib/orderCode";
import { placeText } from "@/lib/i18nKeys";
import { useSlotText } from "@/lib/useSlotText";
import { problemText, type Problem } from "./DriverBits";
import { CARD, PRIMARY, SECONDARY } from "./styles";

const LABEL = { picked_up: "dispatch.parcels.pickedUp", arrived: "dispatch.parcels.arrived" } as const;

/** Loads waiting to be handed over and loads on the road between hubs; deliveries to buyers have their own list. */
export default function ParcelList({
  parcels,
  onChange,
  onMessage,
}: {
  parcels: DriverParcel[];
  onChange: () => void;
  /** Writes to the buyer of this order. */
  onMessage: (orderId: string) => void;
}) {
  const t = useTranslations();
  const slotText = useSlotText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Problem | null>(null);
  const waiting = parcels.filter((p) => !p.handedOver);
  const moving = parcels.filter((p) => p.handedOver && p.legKind !== "last_mile");

  async function report(action: "picked_up" | "arrived", orderIds: string[]) {
    setBusy(true);
    setError(null);
    const r = await inParts(orderIds, (part) => reportParcels(action, part));
    if (r.failed.length > 0) setError({ failed: r.failed });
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
                  {placeText(t, r.from)} → {placeText(t, r.to)}
                </p>
                {r.address && <p className="text-xs text-on-surface mt-0.5">{r.address}</p>}
                <ul className="mt-1 max-h-40 overflow-y-auto text-xs text-on-surface-variant space-y-0.5">
                  {r.parcels.map((p) => (
                    <li key={p.orderId} className="flex items-center justify-between gap-2">
                      <span>
                        <span className="font-mono">{shortOrderId(p.orderId)}</span>
                        {p.redeliver && (
                          <span className="block font-semibold text-on-surface">
                            {t("redelivery.appointment", { slot: slotText(p.redeliver.from) })}
                          </span>
                        )}
                      </span>
                      {p.legKind === "last_mile" && (
                        <button onClick={() => onMessage(p.orderId)} className={SECONDARY}>
                          {t("dispatch.chat.messageBuyer")}
                        </button>
                      )}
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
                    {t("dispatch.parcels.action", { label: t(LABEL[action]), count: r.parcels.length })}
                  </button>
                ) : (
                  <p className="text-xs text-on-surface-variant mt-2">{t("dispatch.parcels.goToHub")}</p>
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
      <h2 className="font-semibold text-on-surface">{t("dispatch.parcels.title")}</h2>
      {section(t("dispatch.parcels.waiting"), waiting, t("dispatch.parcels.emptyWaiting"))}
      {section(t("dispatch.parcels.moving"), moving, t("dispatch.parcels.emptyMoving"))}
      {error && <p className="text-sm text-error">{problemText(t, error)}</p>}
    </section>
  );
}
