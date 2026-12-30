"use client";

import { useTranslations } from "next-intl";
import type { OpenLeg } from "@/lib/dispatch";
import { shortOrderId } from "@/lib/orderCode";
import { placeText, translateOr } from "@/lib/i18nKeys";
import { useWhen } from "./DriverBits";
import { CARD } from "./styles";

/** Where each open parcel is going now, and with whom. */
export default function AdminLegs({ legs }: { legs: OpenLeg[] }) {
  const t = useTranslations();
  const at = useWhen();
  const carrierOf = (l: OpenLeg): string => {
    if (l.driver) return [l.driver.code, l.driver.plate].filter(Boolean).join(" · ");
    return [l.company, l.ref].filter(Boolean).join(" · ") || t("dispatch.admin.legs.none");
  };
  return (
    <section className={CARD}>
      <h2 className="p-5 border-b border-outline-variant font-semibold text-on-surface">{t("dispatch.admin.legs.title")}</h2>
      {legs.length === 0 ? (
        <p className="p-5 text-sm text-on-surface-variant">{t("dispatch.admin.legs.empty")}</p>
      ) : (
        <div className="overflow-auto max-h-[460px]">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-on-surface-variant border-b border-outline-variant">
                <th className="p-3">{t("dispatch.admin.legs.order")}</th>
                <th className="p-3">{t("dispatch.admin.legs.route")}</th>
                <th className="p-3">{t("dispatch.admin.legs.mode")}</th>
                <th className="p-3">{t("dispatch.admin.legs.carrier")}</th>
                <th className="p-3">{t("dispatch.admin.legs.status")}</th>
              </tr>
            </thead>
            <tbody>
              {legs.map((l) => (
                <tr key={l.orderId} className="border-b border-outline-variant last:border-0">
                  <td className="p-3 font-mono font-bold text-deep-navy" title={l.orderId}>
                    {shortOrderId(l.orderId)}
                  </td>
                  <td className="p-3">
                    {placeText(t, l.from)} → {placeText(t, l.to)}
                  </td>
                  <td className="p-3 whitespace-nowrap">{translateOr(t, `dispatch.admin.legs.modes.${l.mode}`, l.mode)}</td>
                  <td className="p-3">{carrierOf(l)}</td>
                  <td className="p-3 whitespace-nowrap">
                    {l.status === "in_transit"
                      ? l.eta && at(l.eta)
                        ? t("dispatch.admin.legs.inTransitEta", { time: at(l.eta) })
                        : t("dispatch.admin.legs.inTransit")
                      : t("dispatch.admin.legs.waiting")}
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
