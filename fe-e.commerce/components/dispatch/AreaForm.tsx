"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  createRequest,
  errorNotice,
  fetchAreas,
  fetchMyRequests,
  withdrawRequest,
  type Areas,
  type ChangeRequest,
  type DriverCard,
} from "@/lib/dispatch";
import { noticeText, type Notice } from "@/lib/i18nKeys";
import { LatestRequest, MIN_REASON } from "./RequestForm";
import { CARD, FIELD, PRIMARY, SECONDARY } from "./styles";
import { useDispatchRefresh } from "./useDispatchRefresh";

/** Asks an admin to move the driver to another hub, among those their remaining parcels allow. */
export default function AreaForm({ profile }: { profile: DriverCard }) {
  const t = useTranslations();
  const [areas, setAreas] = useState<Areas | null>(null);
  const [latest, setLatest] = useState<ChangeRequest | null>(null);
  const [picked, setPicked] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Notice | null>(null);

  const load = useCallback(() => {
    Promise.all([fetchAreas(), fetchMyRequests()])
      .then(([a, all]) => {
        setAreas(a);
        setLatest(all.find((r) => r.type === "hub") ?? null);
      })
      .catch(() => {
        // An older server without moves, or offline: show nothing.
      });
  }, []);
  // What they carry decides the choices, so read them again when it changes.
  useEffect(load, [load, profile.held, profile.hubCode]);
  useDispatchRefresh(load);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorNotice(e, "dispatch.request.failed"));
    } finally {
      setBusy(false);
      load();
    }
  }

  if (!areas) return null;
  // A choice that is no longer allowed counts as none.
  const to = areas.options.some((o) => o.code === picked) ? picked : "";
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await createRequest({ type: "hub", value: to, reason });
      setReason("");
      setPicked("");
    });
  };

  return (
    <section className={`${CARD} p-5 space-y-3`}>
      <h2 className="font-semibold text-on-surface">{t("dispatch.area.title")}</h2>
      <p className="text-sm text-on-surface">{t("dispatch.area.now", { hub: profile.hubName })}</p>
      {latest && <LatestRequest request={latest} />}
      {latest?.status === "pending" ? (
        <button onClick={() => void run(() => withdrawRequest(latest.id))} disabled={busy} className={SECONDARY}>
          {t("dispatch.request.withdraw")}
        </button>
      ) : areas.options.length === 0 ? (
        <p className="text-sm text-on-surface">{t(`dispatch.area.blocked.${areas.blocked ?? "unknown_place"}`, { count: areas.held })}</p>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          {areas.held > 0 && <p className="text-sm text-on-surface">{t("dispatch.area.onlyWay", { count: areas.held })}</p>}
          <select value={to} onChange={(e) => setPicked(e.target.value)} aria-label={t("dispatch.area.pick")} className={FIELD}>
            <option value="">{t("dispatch.area.pick")}</option>
            {areas.options.map((o) => (
              <option key={o.code} value={o.code}>
                {o.name}
              </option>
            ))}
          </select>
          {areas.lastShipper && <p className="text-sm font-semibold text-error">{t("dispatch.area.lastShipper", { hub: profile.hubName })}</p>}
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={500}
            placeholder={t("dispatch.request.reasonPlaceholder", { min: MIN_REASON })}
            aria-label={t("dispatch.request.reasonLabel")}
            className={`${FIELD} h-auto py-2`}
          />
          <p className="text-xs text-on-surface-variant">{t("dispatch.request.limit")}</p>
          <button type="submit" disabled={busy || !to || reason.trim().length < MIN_REASON} className={PRIMARY}>
            {t("dispatch.request.submit")}
          </button>
        </form>
      )}
      {error && <p className="text-sm text-error">{noticeText(t, error)}</p>}
    </section>
  );
}
