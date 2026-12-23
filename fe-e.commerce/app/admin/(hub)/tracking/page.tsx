"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { translateOr } from "@/lib/i18nKeys";
import { hubTypeKey } from "@/lib/placeLabel";
import { fetchAdminHubs, simulate, type AdminHub } from "@/lib/tracking";
import AdminDispatch from "@/components/dispatch/AdminDispatch";
import StaffPanel from "@/components/StaffPanel";

const INPUT =
  "h-10 px-3 border-2 border-deep-navy/20 rounded-lg bg-white text-sm text-on-surface focus:border-primary-container outline-none";
const BTN =
  "px-3 py-2 rounded-lg bg-primary-container text-deep-navy text-sm font-bold border-2 border-transparent hover:border-deep-navy disabled:opacity-50";

export default function AdminTrackingPage() {
  const t = useTranslations("admin.tracking");
  const tAll = useTranslations();
  const [hubs, setHubs] = useState<AdminHub[]>([]);
  // Raw server message ("" = none given); the fallback text is picked at render.
  const [error, setError] = useState<string | null>(null);
  const [orderId, setOrderId] = useState("");
  const [speed, setSpeed] = useState("600");
  const [sim, setSim] = useState<{ speed: number } | { error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    try {
      setHubs(await fetchAdminHubs());
    } catch (e) {
      setError((e as { message?: string })?.message ?? "");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function runSim() {
    const id = orderId.trim();
    if (!id) return;
    setBusy(true);
    setSim(null);
    try {
      const res = await simulate(id, Number(speed) || 600);
      setSim({ speed: res.speed });
    } catch (e) {
      setSim({ error: (e as { message?: string })?.message ?? "" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-6 sm:p-10 max-w-[1100px]">
      <h1 className="text-2xl font-bold text-on-surface mb-6">{t("title")}</h1>
      {error !== null && <p className="text-sm text-error mb-4">{error || t("loadError")}</p>}

      <AdminDispatch
        onChange={() => {
          void load();
          setVersion((v) => v + 1);
        }}
      />

      <div className="border-2 border-deep-navy rounded-xl bg-surface-container-lowest overflow-x-auto mb-6">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-on-surface-variant border-b border-outline-variant">
              <th className="p-3">{t("columns.code")}</th>
              <th className="p-3">{t("columns.name")}</th>
              <th className="p-3">{t("columns.type")}</th>
              <th className="p-3">{t("columns.country")}</th>
              <th className="p-3">{t("columns.staff")}</th>
            </tr>
          </thead>
          <tbody>
            {hubs.map((h) => (
              <tr key={h.code} className="border-b border-outline-variant last:border-0">
                <td className="p-3 font-mono font-bold text-deep-navy">{h.code}</td>
                <td className="p-3">{h.name}</td>
                <td className="p-3">{translateOr(tAll, hubTypeKey(h.type) ?? "", h.type)}</td>
                <td className="p-3">{h.country}</td>
                <td className="p-3">{h.staff.length ? t("staffCount", { count: h.staff.length }) : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <StaffPanel hubs={hubs} version={version} onChange={load} />

      <div className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest">
        <h2 className="font-semibold text-on-surface mb-3">{t("sim.title")}</h2>
        <div className="flex flex-wrap gap-2">
          <input
            value={orderId}
            onChange={(e) => setOrderId(e.target.value)}
            placeholder={t("sim.orderPlaceholder")}
            className={`${INPUT} flex-1 min-w-[220px] font-mono`}
          />
          <input
            type="number"
            min={1}
            max={3600}
            value={speed}
            onChange={(e) => setSpeed(e.target.value)}
            className={`${INPUT} w-28`}
            aria-label={t("sim.speedAria")}
          />
          <button disabled={busy || !orderId.trim()} onClick={runSim} className={BTN}>
            {t("sim.run")}
          </button>
        </div>
        {sim && (
          <p className="text-sm text-on-surface-variant mt-2">
            {"error" in sim ? sim.error || t("sim.failed") : t("sim.started", { speed: sim.speed })}
          </p>
        )}
      </div>
    </div>
  );
}
