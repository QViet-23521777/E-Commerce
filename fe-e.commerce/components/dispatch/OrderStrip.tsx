"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Package } from "lucide-react";
import { shortOrderId } from "@/lib/orderCode";
import type { Goods } from "@/lib/staffChat";

function Item({ item }: { item: Goods }) {
  const t = useTranslations("dispatch.chat");
  const [broken, setBroken] = useState(false);
  return (
    <li className="flex items-center gap-3">
      <span className="w-11 h-11 shrink-0 rounded-lg border border-outline-variant bg-white overflow-hidden flex items-center justify-center">
        {item.image && !broken ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.image} alt="" onError={() => setBroken(true)} className="w-full h-full object-cover" />
        ) : (
          <Package aria-hidden className="w-5 h-5 text-on-surface-variant" />
        )}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-on-surface">{item.name}</span>
        <span className="block text-xs text-on-surface-variant">{t("quantity", { n: item.quantity })}</span>
      </span>
    </li>
  );
}

/** Which order a conversation is about and what is in it; stays above the messages. */
export default function OrderStrip({ orderId, goods, address }: { orderId: string; goods: Goods[]; address?: string | null }) {
  const t = useTranslations("dispatch.chat");
  const [all, setAll] = useState(false);
  const rest = goods.length - 1;
  return (
    <section aria-label={t("order", { order: shortOrderId(orderId) })} className="shrink-0 px-4 py-3 border-b border-outline-variant bg-surface-container space-y-2">
      <p className="text-xs font-semibold text-on-surface-variant">{t("order", { order: shortOrderId(orderId) })}</p>
      {goods.length > 0 && (
        <ul className="space-y-2 max-h-36 overflow-y-auto">
          {(all ? goods : goods.slice(0, 1)).map((g, i) => (
            <Item key={i} item={g} />
          ))}
        </ul>
      )}
      {rest > 0 && (
        <button onClick={() => setAll((v) => !v)} aria-expanded={all} className="text-xs font-semibold text-deep-navy underline underline-offset-2">
          {all ? t("lessGoods") : t("moreGoods", { count: rest })}
        </button>
      )}
      {address && <p className="text-xs text-on-surface-variant line-clamp-2">{t("deliverTo", { address })}</p>}
    </section>
  );
}
