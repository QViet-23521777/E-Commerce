"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { errorNotice, fetchDriverLog, type DriverCard, type LogEntry } from "@/lib/dispatch";
import { noticeText, type Notice } from "@/lib/i18nKeys";
import { DriverLine, LogList, StateBadge } from "./DriverBits";
import Modal from "./Modal";
import { useDispatchRefresh } from "./useDispatchRefresh";

/** What happened between the hub and one driver, newest first. */
export default function DriverLog({ driver, onClose }: { driver: DriverCard; onClose: () => void }) {
  const t = useTranslations();
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [error, setError] = useState<Notice | null>(null);

  const load = useCallback(() => {
    fetchDriverLog(driver.userId)
      .then((e) => {
        setEntries(e);
        setError(null);
      })
      .catch((e) => setError(errorNotice(e, "dispatch.channel.loadFailed")));
  }, [driver.userId]);
  useEffect(load, [load]);
  useDispatchRefresh(load);

  return (
    <Modal title={t("dispatch.channel.title")} onClose={onClose}>
      <div className="flex items-start justify-between gap-3 mb-4">
        <DriverLine driver={driver} />
        <StateBadge state={driver.state} />
      </div>
      {error ? (
        <p className="text-sm text-error">{noticeText(t, error)}</p>
      ) : entries ? (
        <LogList entries={entries} />
      ) : (
        <p className="text-sm text-on-surface-variant">{t("common.loading")}</p>
      )}
    </Modal>
  );
}
