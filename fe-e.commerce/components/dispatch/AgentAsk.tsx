"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { BellRing } from "lucide-react";
import { errorNotice, fetchAgentAsks, setDuty, type AgentAsk as Ask } from "@/lib/dispatch";
import { noticeText, placeText, type Notice } from "@/lib/i18nKeys";
import { unlockSound } from "./chime";
import { PRIMARY } from "./styles";
import { useDispatchRefresh } from "./useDispatchRefresh";

/**
 * A hub that needs this driver while their "Nhận việc" is off, and late parcels
 * they already have. Only the driver turns work on: the assistant asks, it never
 * decides for them.
 */
export default function AgentAsk({ onDuty, onChange }: { onDuty: boolean; onChange: () => void }) {
  const t = useTranslations();
  const [asks, setAsks] = useState<Ask[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Notice | null>(null);

  const load = useCallback(() => {
    fetchAgentAsks()
      .then(setAsks)
      .catch(() => {
        // Nothing to show is the safe answer.
      });
  }, []);
  useEffect(load, [load, onDuty]);
  useDispatchRefresh(load);

  const late = asks.find((a) => a.late);
  const ask = onDuty ? undefined : asks.find((a) => !a.late);

  async function turnOn() {
    unlockSound();
    setBusy(true);
    setError(null);
    try {
      await setDuty(true);
      setAsks([]);
      onChange();
    } catch (e) {
      setError(errorNotice(e, "dispatch.duty.toggleFailed"));
    } finally {
      setBusy(false);
    }
  }

  const hurry = late && (
    <section role="alert" className="mb-6 border-2 border-orange-400 bg-orange-50 rounded-xl p-4">
      <p className="flex items-start gap-2 text-sm text-on-surface">
        <BellRing className="w-4 h-4 shrink-0 mt-0.5 text-orange-600" />
        <span>{t("dispatch.agent.hurry", { count: late.count ?? 1 })}</span>
      </p>
    </section>
  );
  if (!ask) return hurry ?? null;
  return (
    <>
    {hurry}
    <section role="alert" className="mb-6 border-2 border-orange-400 bg-orange-50 rounded-xl p-4">
      <p className="flex items-start gap-2 text-sm text-on-surface">
        <BellRing className="w-4 h-4 shrink-0 mt-0.5 text-orange-600" />
        <span>
          {ask.count
            ? t("dispatch.agent.askCount", { hub: placeText(t, ask.hubName), count: ask.count })
            : t("dispatch.agent.ask", { hub: placeText(t, ask.hubName) })}
        </span>
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button onClick={() => void turnOn()} disabled={busy} className={PRIMARY}>
          {t("dispatch.agent.turnOn")}
        </button>
        <span className="text-xs text-on-surface-variant">{t("dispatch.agent.askHint")}</span>
      </div>
      {error && <p className="text-sm text-error mt-2">{noticeText(t, error)}</p>}
    </section>
    </>
  );
}
