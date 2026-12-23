"use client";

import { useTranslations } from "next-intl";
import type { Incoming } from "@/lib/dispatch";
import { hasValidDate } from "@/lib/analytics";
import { placeText } from "@/lib/i18nKeys";
import { useWhen } from "./DriverBits";
import { CARD } from "./styles";

/** Loads on their way to this hub: who or what brings them, from where, and when. */
export default function IncomingList({ incoming }: { incoming: Incoming[] }) {
  const t = useTranslations();
  const when = useWhen();
  return (
    <section className={CARD}>
      <h2 className="p-5 border-b border-outline-variant font-semibold text-on-surface">{t("dispatch.incoming.title")}</h2>
      {incoming.length === 0 ? (
        <p className="p-5 text-sm text-on-surface-variant">{t("dispatch.incoming.empty")}</p>
      ) : (
        <ul className="divide-y divide-outline-variant max-h-[320px] overflow-y-auto">
          {incoming.map((i, n) => (
            <li key={n} className="px-5 py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-on-surface">
                  {i.driver
                    ? `${i.driver.code} · ${i.driver.name ?? t("dispatch.driver.unnamed")}`
                    : [i.company, i.ref].filter(Boolean).join(" · ") || t("dispatch.incoming.noDriver")}
                </p>
                {i.driver && (
                  <p className="text-xs text-on-surface-variant">
                    {[i.driver.vehicleType, i.driver.plate ?? t("dispatch.driver.noPlate")].filter(Boolean).join(" · ")}
                  </p>
                )}
              </div>
              <p className="text-xs text-on-surface-variant">
                {t("dispatch.incoming.line", {
                  from: placeText(t, i.from),
                  count: i.count,
                  eta: i.eta && hasValidDate(i.eta) ? t("dispatch.incoming.expected", { time: when(i.eta) }) : t("dispatch.incoming.notLeft"),
                })}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
