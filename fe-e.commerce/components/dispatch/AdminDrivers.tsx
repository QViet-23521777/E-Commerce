"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { DriverCard } from "@/lib/dispatch";
import { stateLabelKey, type DriverState } from "@/lib/dispatchView";
import { DriverLine, StateBadge } from "./DriverBits";
import { CARD, FIELD, chip } from "./styles";

const FILTERS: (DriverState | "all")[] = ["all", "free", "busy", "off"];

/** Every driver of every hub and what they are doing now. */
export default function AdminDrivers({ drivers }: { drivers: DriverCard[] }) {
  const t = useTranslations();
  const locale = useLocale();
  const [filter, setFilter] = useState<DriverState | "all">("all");
  const [hub, setHub] = useState("");
  const hubs = [...new Map(drivers.map((d) => [d.hubCode, d.hubName]))].sort((a, b) => a[1].localeCompare(b[1], locale));
  const inHub = hub ? drivers.filter((d) => d.hubCode === hub) : drivers;
  const shown = filter === "all" ? inHub : inHub.filter((d) => d.state === filter);

  return (
    <section className={CARD}>
      <div className="p-5 border-b border-outline-variant flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-on-surface">{t("dispatch.admin.drivers.title")}</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {FILTERS.map((f) => (
            <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f} className={chip(filter === f)}>
              {f === "all" ? t("dispatch.drivers.all") : t(stateLabelKey(f))} {f === "all" ? inHub.length : inHub.filter((d) => d.state === f).length}
            </button>
          ))}
          <select value={hub} onChange={(e) => setHub(e.target.value)} aria-label={t("dispatch.admin.drivers.filterHub")} className={`${FIELD} w-auto h-8 text-xs`}>
            <option value="">{t("dispatch.admin.drivers.allHubs")}</option>
            {hubs.map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="p-5 text-sm text-on-surface-variant">{t("dispatch.admin.drivers.none")}</p>
      ) : (
        <ul className="divide-y divide-outline-variant max-h-[460px] overflow-y-auto">
          {shown.map((d) => (
            <li key={d.userId} className="px-5 py-3 flex items-center justify-between gap-3">
              <DriverLine driver={d} />
              <div className="text-right shrink-0">
                <StateBadge state={d.state} />
                <p className="text-xs text-on-surface-variant mt-1">{d.hubName}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
