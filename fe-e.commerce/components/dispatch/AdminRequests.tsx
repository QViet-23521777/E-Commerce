"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { approveRequest, errorNotice, rejectRequest, type ChangeRequest, type HubAfter } from "@/lib/dispatch";
import { noticeText, type Notice } from "@/lib/i18nKeys";
import { useWhen } from "./DriverBits";
import { useRequestText } from "./RequestForm";
import { CARD, FIELD, PRIMARY, SECONDARY } from "./styles";

/** How one hub is staffed once the driver has moved. */
function AfterMove({ hub, after }: { hub: string; after: HubAfter }) {
  const t = useTranslations();
  return (
    <li className={after.noShipper || after.lacks ? "text-error font-semibold" : "text-on-surface-variant"}>
      {after.noShipper
        ? t("dispatch.admin.requests.afterNone", { hub })
        : t(after.lacks ? "dispatch.admin.requests.afterShort" : "dispatch.admin.requests.after", { hub, count: after.shippers })}
    </li>
  );
}

function RequestRow({ request: r, onDone }: { request: ChangeRequest; onDone: () => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Notice | null>(null);
  const t = useTranslations();
  const at = useWhen();
  const requestText = useRequestText();

  async function decide(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      onDone();
    } catch (e) {
      setError(errorNotice(e, "dispatch.admin.requests.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-on-surface">
            <span className="font-mono text-deep-navy">{r.driverCode || t("dispatch.admin.requests.leftHub")}</span>{" "}
            <span className="capitalize">{r.name ?? ""}</span>
            {r.hubName ? ` · ${r.hubName}` : ""}
          </p>
          <p className="text-sm text-on-surface mt-0.5">{requestText(r)}</p>
          <p className="text-sm text-on-surface-variant mt-1 break-words">{t("dispatch.request.reason", { note: r.reason })}</p>
          {r.impact && (
            <ul className="text-sm mt-1">
              <AfterMove hub={r.from} after={r.impact.from} />
              <AfterMove hub={r.to} after={r.impact.to} />
            </ul>
          )}
          <p className="text-xs text-on-surface-variant mt-1">{at(r.createdAt)}</p>
        </div>
        {!rejecting && (
          <div className="flex gap-2">
            <button onClick={() => setRejecting(true)} disabled={busy} className={SECONDARY}>
              {t("dispatch.admin.requests.reject")}
            </button>
            <button onClick={() => void decide(() => approveRequest(r.id))} disabled={busy} className={PRIMARY}>
              {t("dispatch.admin.requests.approve")}
            </button>
          </div>
        )}
      </div>
      {rejecting && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void decide(() => rejectRequest(r.id, note));
          }}
          className="flex flex-wrap gap-2 mt-3"
        >
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
            placeholder={t("dispatch.admin.requests.notePlaceholder")}
            aria-label={t("dispatch.admin.requests.noteAria")}
            autoFocus
            className={`${FIELD} flex-1 min-w-[220px]`}
          />
          <button type="button" onClick={() => setRejecting(false)} disabled={busy} className={SECONDARY}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={busy || !note.trim()} className={PRIMARY}>
            {t("dispatch.admin.requests.sendReject")}
          </button>
        </form>
      )}
      {error && <p className="text-sm text-error mt-2">{noticeText(t, error)}</p>}
    </li>
  );
}

/** Drivers asking for another kind, capacity or hub. Shown only when someone waits. */
export default function AdminRequests({ requests, onDone }: { requests: ChangeRequest[]; onDone: () => void }) {
  const t = useTranslations();
  if (requests.length === 0) return null;
  return (
    <section className={CARD}>
      <h2 className="p-5 border-b border-outline-variant font-semibold text-on-surface">
        {t("dispatch.admin.requests.title", { total: requests.length })}
      </h2>
      <ul className="divide-y divide-outline-variant">
        {requests.map((r) => (
          <RequestRow key={r.id} request={r} onDone={onDone} />
        ))}
      </ul>
    </section>
  );
}
