"use client";

import { useTranslations } from "next-intl";
import type { DriverCard, LogEntry } from "@/lib/dispatch";
import { hasValidDate } from "@/lib/analytics";
import { failureGroups, logDesc, stateLabelKey, taskDescs, type DriverState } from "@/lib/dispatchView";
import { placeText, tDesc, translateOr, type Notice } from "@/lib/i18nKeys";
import { useFormat } from "@/lib/useFormat";

// Small pieces shared by the hub, driver and admin screens.

const TONE: Record<DriverState, string> = {
  free: "bg-emerald-50 text-emerald-800 border-emerald-200",
  busy: "bg-amber-50 text-amber-800 border-amber-200",
  off: "bg-slate-50 text-slate-600 border-slate-200",
};

/** Something to show later: a notice, or the failures of a bulk action (grouped when shown). */
export type Problem = Notice | { failed: { orderId: string; message: string }[] };

type Translator = (key: never, values?: never) => string;

export function problemText(t: Translator, p: Problem): string {
  if ("failed" in p) {
    return failureGroups(p.failed)
      .map((g) => tDesc(t, { key: "dispatch.bulk.line", values: { message: g.message || tDesc(t, { key: "dispatch.bulk.failed" }), count: g.count } }))
      .join(" · ");
  }
  return "text" in p ? p.text : tDesc(t, p);
}

export function StateBadge({ state }: { state: DriverState }) {
  const t = useTranslations();
  return (
    <span className={`inline-block px-2 py-0.5 rounded-full border text-[11px] font-semibold ${TONE[state]}`}>
      {t(stateLabelKey(state))}
    </span>
  );
}

/** Code, name, vehicle and plate of a driver, with what they are carrying. */
export function DriverLine({ driver, showTasks = true }: { driver: DriverCard; showTasks?: boolean }) {
  const t = useTranslations();
  const tasks = showTasks ? taskDescs(driver.tasks).map((d) => tDesc(t, { ...d, values: { ...d.values, from: placeText(t, String(d.values?.from)), to: placeText(t, String(d.values?.to)) } })).join(" · ") : "";
  return (
    <div className="min-w-0">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="font-mono font-bold text-deep-navy">{driver.code}</span>
        <span className="font-semibold text-on-surface capitalize">{driver.name ?? t("dispatch.driver.unnamed")}</span>
        {driver.sample && (
          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold">{t("dispatch.driver.sample")}</span>
        )}
      </p>
      <p className="text-xs text-on-surface-variant mt-0.5 first-letter:uppercase">
        {[
          driver.vehicleType || t(`dispatch.kind.${driver.kind}`),
          driver.plate ?? t("dispatch.driver.noPlate"),
          t("dispatch.driver.holding", { held: driver.held, capacity: driver.capacity }),
        ].join(" · ")}
      </p>
      {tasks && <p className="text-xs text-on-surface-variant mt-0.5">{tasks}</p>}
    </div>
  );
}

/** Day, month and time of an instant in the shown language; "" for a missing or broken date. */
export function useWhen(): (iso: string) => string {
  const f = useFormat();
  return (iso) => (hasValidDate(iso) ? f.dateTime(iso) : "");
}

// i18n: remove when the admin dispatch screens use useWhen (phase 4 task 7)
export const when = (iso: string): string =>
  new Date(iso).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }); // i18n-ignore legacy until task 7

/** One log line. A missing driver code reads "someone", capitalised when it starts the sentence. */
export function useLogLine(): (e: LogEntry) => string {
  const t = useTranslations();
  return (e) => {
    const desc = logDesc(e);
    const someone = t("dispatch.log.someone");
    const values = { ...desc.values } as Record<string, string | number>;
    if ("who" in values && values.who === "") values.who = someone;
    if ("code" in values && values.code === "") values.code = someone;
    const changes = (desc.changes ?? [])
      .map((c) => {
        const show = (v: unknown) =>
          v === null || v === undefined || v === ""
            ? t("dispatch.log.empty")
            : v === "truck" || v === "shipper"
              ? t(`dispatch.kind.${v}`)
              : String(v);
        return `${translateOr(t, `dispatch.field.${c.field}`, c.field)}: ${show(c.from)} → ${show(c.to)}`;
      })
      .join(", ");
    const text = tDesc(t, { key: desc.key, values: { ...values, changes } });
    return text.startsWith(someone) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  };
}

export function LogList({ entries, showHub = false }: { entries: LogEntry[]; showHub?: boolean }) {
  const t = useTranslations();
  const line = useLogLine();
  const when = useWhen();
  if (entries.length === 0) return <p className="text-sm text-on-surface-variant">{t("dispatch.channel.empty")}</p>;
  return (
    <ul className="space-y-2">
      {entries.map((e) => (
        <li key={e.id} className="text-sm">
          <span className="text-on-surface">{line(e)}</span>{" "}
          <span className="text-xs text-on-surface-variant whitespace-nowrap">
            {showHub ? `${e.hubName} · ` : ""}
            {when(e.at)}
          </span>
        </li>
      ))}
    </ul>
  );
}
