"use client";

import { useState } from "react";
import Modal from "./Modal";
import { FIELD, PRIMARY, SECONDARY } from "./styles";

/** Airline or shipping line and its number; both may stay empty. */
export default function TransportDialog({
  count,
  mode,
  initial,
  submitLabel,
  onClose,
  onSubmit,
}: {
  count: number;
  mode: "air" | "sea";
  initial?: { company: string | null; ref: string | null } | null;
  submitLabel: string;
  onClose: () => void;
  onSubmit: (p: { company: string; ref: string }) => void;
}) {
  const [company, setCompany] = useState(initial?.company ?? "");
  const [ref, setRef] = useState(initial?.ref ?? "");
  const air = mode === "air";
  return (
    <Modal title={`${air ? "Chuyến bay" : "Chuyến tàu"} cho ${count} kiện`} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({ company: company.trim(), ref: ref.trim() });
        }}
        className="space-y-4"
      >
        <label className="block text-sm font-semibold text-on-surface">
          {air ? "Hãng bay" : "Hãng tàu"}
          <input value={company} onChange={(e) => setCompany(e.target.value)} maxLength={80} className={`${FIELD} mt-1 font-normal`} />
        </label>
        <label className="block text-sm font-semibold text-on-surface">
          {air ? "Số hiệu chuyến bay" : "Tên hoặc số hiệu tàu"}
          <input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={80} className={`${FIELD} mt-1 font-normal`} />
        </label>
        <p className="text-xs text-on-surface-variant">Có thể để trống và bổ sung sau, trước khi hàng tới nơi.</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={SECONDARY}>
            Đóng
          </button>
          <button type="submit" className={PRIMARY}>
            {submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
