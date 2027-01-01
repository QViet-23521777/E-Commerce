"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { cancelDispatch, createDispatch, errorNotice, type DispatchView, type DriverCard } from "@/lib/dispatch";
import { noticeText, type Notice } from "@/lib/i18nKeys";
import { useSlotText } from "@/lib/useSlotText";
import { DriverLine, StateBadge } from "./DriverBits";
import Modal from "./Modal";
import { PRIMARY, SECONDARY } from "./styles";

/** Sends parcels to one driver, or lets the system find the nearest free one. */
export default function AssignDialog({
  orderIds,
  route,
  appointments = [],
  lastMile,
  drivers,
  initial,
  replaces,
  taken,
  onClose,
  onSent,
}: {
  orderIds: string[];
  route: string;
  /** Start of the times agreed on with buyers, for the parcels that have one. */
  appointments?: string[];
  /** Only shippers may go to the buyer. */
  lastMile: boolean;
  drivers: DriverCard[];
  initial?: string;
  /** The search under way for these parcels; it ends once a choice is sent. */
  replaces?: string;
  /** Someone took them while this was open. */
  taken?: boolean;
  onClose: () => void;
  onSent: (sent: DispatchView) => void;
}) {
  const t = useTranslations();
  const slotText = useSlotText();
  const able = drivers.filter((d) => d.onDuty && (!lastMile || d.kind === "shipper") && d.capacity - d.held >= orderIds.length);
  const [driverId, setDriverId] = useState(initial && able.some((d) => d.userId === initial) ? initial : "");
  const [ended, setEnded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Notice | null>(
    initial && !able.some((d) => d.userId === initial) ? { key: "dispatch.assign.cannotCarry" } : null,
  );

  // Ending the old search ourselves also takes it off the list.
  const gone = !!taken && !busy && !ended;

  async function send() {
    setBusy(true);
    setError(null);
    try {
      if (replaces && !ended) {
        await cancelDispatch(replaces);
        setEnded(true);
      }
      onSent(await createDispatch(orderIds, driverId || undefined));
    } catch (e) {
      setError(errorNotice(e, "dispatch.assign.failed"));
      setBusy(false);
    }
  }

  const option = (value: string, content: React.ReactNode) => (
    <label
      key={value}
      className={`flex items-center gap-3 p-3 rounded-lg border-2 cursor-pointer ${
        driverId === value ? "border-deep-navy" : "border-deep-navy/15 hover:border-deep-navy/40"
      }`}
    >
      <input
        type="radio"
        name="driver"
        checked={driverId === value}
        onChange={() => setDriverId(value)}
        className="w-4 h-4 accent-deep-navy shrink-0"
      />
      {content}
    </label>
  );

  return (
    <Modal title={t("dispatch.assign.title", { count: orderIds.length })} onClose={onClose}>
      <p className="text-sm text-on-surface-variant">{route}</p>
      {[...new Set(appointments)].sort().map((from) => (
        <p key={from} className="text-sm font-semibold text-on-surface mt-1">
          {t("redelivery.appointment", { slot: slotText(from) })}
        </p>
      ))}
      <div className="mb-4" />
      <div className="space-y-2 max-h-[45vh] overflow-y-auto">
        {option(
          "",
          <div>
            <p className="text-sm font-semibold text-on-surface">{t("dispatch.assign.auto")}</p>
            <p className="text-xs text-on-surface-variant">{t("dispatch.assign.autoHint")}</p>
          </div>,
        )}
        {able.map((d) =>
          option(
            d.userId,
            <div className="flex flex-1 items-center justify-between gap-3 min-w-0">
              <DriverLine driver={d} showTasks={false} />
              <StateBadge state={d.state} />
            </div>,
          ),
        )}
      </div>
      <p className="text-xs text-on-surface-variant mt-3">
        {t("dispatch.assign.timing")}
      </p>
      {gone && <p role="alert" className="text-sm text-error mt-3">{t("dispatch.assign.taken")}</p>}
      {error && (
        <p role="alert" className="text-sm text-error mt-3">
          {noticeText(t, error)}
        </p>
      )}
      <div className="flex justify-end gap-2 mt-4">
        <button onClick={onClose} disabled={busy} className={SECONDARY}>
          {t("common.close")}
        </button>
        <button onClick={send} disabled={busy || gone} className={PRIMARY}>
          {busy ? t("dispatch.assign.sending") : t("dispatch.assign.send")}
        </button>
      </div>
    </Modal>
  );
}
