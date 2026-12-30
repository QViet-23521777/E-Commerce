"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  createRequest,
  errorNotice,
  fetchMyRequests,
  withdrawRequest,
  type ChangeRequest,
  type DriverCard,
} from "@/lib/dispatch";
import { noticeText, translateOr, type Notice } from "@/lib/i18nKeys";
import { useWhen } from "./DriverBits";
import { CARD, FIELD, PRIMARY, SECONDARY } from "./styles";
import { useDispatchRefresh } from "./useDispatchRefresh";

export const MIN_REASON = 20;

/** The one-line summary of a change request in the shown language. */
export function useRequestText(): (r: ChangeRequest) => string {
  const t = useTranslations();
  return (r) => {
    if (r.type === "hub") return t("dispatch.request.hubLine", { from: r.from, to: r.to });
    return r.type === "kind"
      ? t("dispatch.request.kindLine", {
          from: translateOr(t, `dispatch.kind.${r.from}`, r.from),
          to: translateOr(t, `dispatch.kind.${r.to}`, r.to),
        })
      : t("dispatch.request.capacityLine", { from: r.from, to: Number(r.to) });
  };
}

/** How the driver's last request went. */
export function LatestRequest({ request: r }: { request: ChangeRequest }) {
  const t = useTranslations();
  const at = useWhen();
  const requestText = useRequestText();
  return (
    <div className="text-sm border-2 border-deep-navy/15 rounded-lg p-3">
      <p className="font-semibold text-on-surface">{requestText(r)}</p>
      <p className="text-xs text-on-surface-variant mt-0.5">
        {t(`dispatch.request.${r.status}`)} · {at(r.createdAt)}
      </p>
      {r.decisionNote && <p className="text-xs text-on-surface mt-1">{t("dispatch.request.reason", { note: r.decisionNote })}</p>}
    </div>
  );
}

/** Asks an admin for another kind or capacity, and shows how the last request went. */
export default function RequestForm({ profile }: { profile: DriverCard }) {
  const t = useTranslations();
  const [latest, setLatest] = useState<ChangeRequest | null>(null);
  const [type, setType] = useState<"capacity" | "kind">("capacity");
  const [capacity, setCapacity] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Notice | null>(null);
  const otherKind = profile.kind === "shipper" ? "truck" : "shipper";

  const load = useCallback(() => {
    fetchMyRequests()
      .then((all) => setLatest(all.find((r) => r.type !== "hub") ?? null))
      .catch(() => {});
  }, []);
  useEffect(load, [load]);
  useDispatchRefresh(load);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      load();
    } catch (e) {
      setError(errorNotice(e, "dispatch.request.failed"));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    void run(async () => {
      await createRequest({ type, value: type === "kind" ? otherKind : Number(capacity), reason });
      setReason("");
      setCapacity("");
    });
  }

  const ready = reason.trim().length >= MIN_REASON && (type === "kind" || Number(capacity) >= 1);
  return (
    <section className={`${CARD} p-5 space-y-3`}>
      <h2 className="font-semibold text-on-surface">{t("dispatch.request.title")}</h2>
      {latest && <LatestRequest request={latest} />}
      {latest?.status === "pending" ? (
        <button onClick={() => void run(() => withdrawRequest(latest.id))} disabled={busy} className={SECONDARY}>
          {t("dispatch.request.withdraw")}
        </button>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <select
            value={type}
            onChange={(e) => setType(e.target.value as "capacity" | "kind")}
            aria-label={t("dispatch.request.want")}
            className={FIELD}
          >
            <option value="capacity">{t("dispatch.request.capacityOption", { count: profile.capacity })}</option>
            <option value="kind">{t("dispatch.request.switchTo", { kind: t(`dispatch.kind.${otherKind}`) })}</option>
          </select>
          {type === "capacity" && (
            <input
              type="number"
              min={1}
              max={1000}
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              placeholder={t("dispatch.request.newCount")}
              aria-label={t("dispatch.request.newCount")}
              className={FIELD}
            />
          )}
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
          <button type="submit" disabled={busy || !ready} className={PRIMARY}>
            {t("dispatch.request.submit")}
          </button>
        </form>
      )}
      {error && <p className="text-sm text-error">{noticeText(t, error)}</p>}
    </section>
  );
}
