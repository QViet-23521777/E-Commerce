"use client";

import { useState } from "react";
import { createDispatch, errorText, type DriverCard } from "@/lib/dispatch";
import { DriverLine, StateBadge } from "./DriverBits";
import Modal from "./Modal";
import { PRIMARY, SECONDARY } from "./styles";

/** Sends parcels to one driver, or lets the system find the nearest free one. */
export default function AssignDialog({
  orderIds,
  route,
  lastMile,
  drivers,
  initial,
  onClose,
  onSent,
}: {
  orderIds: string[];
  route: string;
  /** Only shippers may go to the buyer. */
  lastMile: boolean;
  drivers: DriverCard[];
  initial?: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const able = drivers.filter((d) => d.onDuty && (!lastMile || d.kind === "shipper") && d.capacity - d.held >= orderIds.length);
  const [driverId, setDriverId] = useState(initial && able.some((d) => d.userId === initial) ? initial : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(
    initial && !able.some((d) => d.userId === initial) ? "Người bạn chọn không chở được các kiện này." : "",
  );

  async function send() {
    setBusy(true);
    setError("");
    try {
      await createDispatch(orderIds, driverId || undefined);
      onSent();
    } catch (e) {
      setError(errorText(e, "Không giao được đơn."));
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
    <Modal title={`Giao ${orderIds.length} kiện`} onClose={onClose}>
      <p className="text-sm text-on-surface-variant mb-4">{route}</p>
      <div className="space-y-2 max-h-[45vh] overflow-y-auto">
        {option(
          "",
          <div>
            <p className="text-sm font-semibold text-on-surface">Để hệ thống chọn</p>
            <p className="text-xs text-on-surface-variant">Hỏi người rảnh gần kho nhất trước, không ai nhận thì chuyển tiếp.</p>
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
        Người rảnh có 5 phút để trả lời, người đang bận có 2 phút.
      </p>
      {error && (
        <p role="alert" className="text-sm text-error mt-3">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 mt-4">
        <button onClick={onClose} disabled={busy} className={SECONDARY}>
          Đóng
        </button>
        <button onClick={send} disabled={busy} className={PRIMARY}>
          {busy ? "Đang gửi…" : "Gửi đơn"}
        </button>
      </div>
    </Modal>
  );
}
