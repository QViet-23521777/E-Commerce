"use client";

import { useTranslations } from "next-intl";
import type { Staffing } from "@/lib/dispatch";
import { CARD } from "./styles";

/** Hubs that need people sent to them. Shown only when there are some. */
export default function AdminStaffing({ hubs }: { hubs: Staffing[] }) {
  const t = useTranslations();
  if (hubs.length === 0) return null;
  const text = (h: Staffing) => {
    if (h.noShipper) return t("dispatch.admin.staffing.noShipper", { count: h.toBuyer });
    if (h.lacks === "shipper") return t("dispatch.admin.staffing.shipper", { count: h.toBuyer, room: h.shipperRoom });
    return t("dispatch.admin.staffing.driver", { count: h.toBuyer + h.onward + h.pickup, room: h.shipperRoom + h.truckRoom });
  };
  return (
    <section className={CARD}>
      <h2 className="p-5 border-b border-outline-variant font-semibold text-on-surface">
        {t("dispatch.admin.staffing.title", { count: hubs.length })}
      </h2>
      <ul className="divide-y divide-outline-variant max-h-80 overflow-y-auto">
        {hubs.map((h) => (
          <li key={h.hubId} className="px-5 py-3 text-sm">
            <p className="font-semibold text-on-surface">{h.hubName}</p>
            <p className={h.noShipper ? "text-error" : "text-on-surface-variant"}>{text(h)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
