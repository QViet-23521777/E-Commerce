"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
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
  const t = useTranslations();
  const [company, setCompany] = useState(initial?.company ?? "");
  const [ref, setRef] = useState(initial?.ref ?? "");
  const air = mode === "air";
  return (
    <Modal title={t(air ? "dispatch.transport.titleAir" : "dispatch.transport.titleSea", { count })} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({ company: company.trim(), ref: ref.trim() });
        }}
        className="space-y-4"
      >
        <label className="block text-sm font-semibold text-on-surface">
          {t(air ? "dispatch.transport.airline" : "dispatch.transport.shipLine")}
          <input value={company} onChange={(e) => setCompany(e.target.value)} maxLength={80} className={`${FIELD} mt-1 font-normal`} />
        </label>
        <label className="block text-sm font-semibold text-on-surface">
          {t(air ? "dispatch.transport.flightNo" : "dispatch.transport.shipNo")}
          <input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={80} className={`${FIELD} mt-1 font-normal`} />
        </label>
        <p className="text-xs text-on-surface-variant">{t("dispatch.transport.hint")}</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={SECONDARY}>
            {t("common.close")}
          </button>
          <button type="submit" className={PRIMARY}>
            {submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
