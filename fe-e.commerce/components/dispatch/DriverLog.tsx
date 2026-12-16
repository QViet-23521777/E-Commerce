"use client";

import { useCallback, useEffect, useState } from "react";
import { errorText, fetchDriverLog, type DriverCard, type LogEntry } from "@/lib/dispatch";
import { DriverLine, LogList, StateBadge } from "./DriverBits";
import Modal from "./Modal";
import { useDispatchRefresh } from "./useDispatchRefresh";

/** What happened between the hub and one driver, newest first. */
export default function DriverLog({ driver, onClose }: { driver: DriverCard; onClose: () => void }) {
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    fetchDriverLog(driver.userId)
      .then((e) => {
        setEntries(e);
        setError("");
      })
      .catch((e) => setError(errorText(e, "Không tải được tin.")));
  }, [driver.userId]);
  useEffect(load, [load]);
  useDispatchRefresh(load);

  return (
    <Modal title="Kênh với người chở" onClose={onClose}>
      <div className="flex items-start justify-between gap-3 mb-4">
        <DriverLine driver={driver} />
        <StateBadge state={driver.state} />
      </div>
      {error ? (
        <p className="text-sm text-error">{error}</p>
      ) : entries ? (
        <LogList entries={entries} />
      ) : (
        <p className="text-sm text-on-surface-variant">Đang tải…</p>
      )}
    </Modal>
  );
}
