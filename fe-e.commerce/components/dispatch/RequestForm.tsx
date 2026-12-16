"use client";

import { useCallback, useEffect, useState } from "react";
import {
  KIND_LABEL,
  createRequest,
  errorText,
  fetchMyRequests,
  withdrawRequest,
  type ChangeRequest,
  type DriverCard,
} from "@/lib/dispatch";
import { when } from "./DriverBits";
import { CARD, FIELD, PRIMARY, SECONDARY } from "./styles";
import { useDispatchRefresh } from "./useDispatchRefresh";

const MIN_REASON = 20;
const STATUS: Record<ChangeRequest["status"], string> = {
  pending: "Đang chờ admin duyệt",
  approved: "Đã duyệt",
  rejected: "Bị từ chối",
  withdrawn: "Đã rút lại",
};

export const requestText = (r: ChangeRequest): string =>
  r.type === "kind"
    ? `Đổi loại: ${KIND_LABEL[r.from as "shipper"] ?? r.from} → ${KIND_LABEL[r.to as "truck"] ?? r.to}`
    : `Đổi sức chở: ${r.from} → ${r.to} kiện`;

/** Asks an admin for another kind or capacity, and shows how the last request went. */
export default function RequestForm({ profile }: { profile: DriverCard }) {
  const [latest, setLatest] = useState<ChangeRequest | null>(null);
  const [type, setType] = useState<"capacity" | "kind">("capacity");
  const [capacity, setCapacity] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const otherKind = profile.kind === "shipper" ? "truck" : "shipper";

  const load = useCallback(() => {
    fetchMyRequests()
      .then((all) => setLatest(all[0] ?? null))
      .catch(() => {});
  }, []);
  useEffect(load, [load]);
  useDispatchRefresh(load);

  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await work();
      load();
    } catch (e) {
      setError(errorText(e, "Không gửi được yêu cầu."));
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
      <h2 className="font-semibold text-on-surface">Xin đổi loại hoặc sức chở</h2>
      {latest && (
        <div className="text-sm border-2 border-deep-navy/15 rounded-lg p-3">
          <p className="font-semibold text-on-surface">{requestText(latest)}</p>
          <p className="text-xs text-on-surface-variant mt-0.5">
            {STATUS[latest.status]} · {when(latest.createdAt)}
          </p>
          {latest.decisionNote && <p className="text-xs text-on-surface mt-1">Lý do: {latest.decisionNote}</p>}
        </div>
      )}
      {latest?.status === "pending" ? (
        <button onClick={() => void run(() => withdrawRequest(latest.id))} disabled={busy} className={SECONDARY}>
          Rút lại yêu cầu
        </button>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <select
            value={type}
            onChange={(e) => setType(e.target.value as "capacity" | "kind")}
            aria-label="Muốn đổi"
            className={FIELD}
          >
            <option value="capacity">Sức chở (hiện {profile.capacity} kiện)</option>
            <option value="kind">Chuyển thành {KIND_LABEL[otherKind]}</option>
          </select>
          {type === "capacity" && (
            <input
              type="number"
              min={1}
              max={1000}
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
              placeholder="Số kiện mới"
              aria-label="Số kiện mới"
              className={FIELD}
            />
          )}
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={500}
            placeholder={`Lý do (ít nhất ${MIN_REASON} ký tự)`}
            aria-label="Lý do"
            className={`${FIELD} h-auto py-2`}
          />
          <p className="text-xs text-on-surface-variant">Tối đa 2 yêu cầu mỗi 30 ngày.</p>
          <button type="submit" disabled={busy || !ready} className={PRIMARY}>
            Gửi admin duyệt
          </button>
        </form>
      )}
      {error && <p className="text-sm text-error">{error}</p>}
    </section>
  );
}
