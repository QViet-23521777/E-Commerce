"use client";

import { ShoppingBag } from "lucide-react";
import { useTranslations } from "next-intl";
import { formatVND } from "@/lib/products";
import type { PinnedProduct } from "@/lib/liveState";

export default function PinnedCard({
  product,
  onBuy,
}: {
  product: PinnedProduct;
  onBuy: () => void;
}) {
  const t = useTranslations("live");
  return (
    <div className="flex items-center gap-3 rounded-xl border-2 border-deep-navy bg-white p-3">
      {product.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={product.image} alt={product.name} className="h-16 w-16 rounded-lg object-cover" />
      ) : (
        <div className="flex h-16 w-16 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant">
          <ShoppingBag className="h-6 w-6" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-on-surface">{product.name}</p>
        <p className="font-bold text-primary">{formatVND(product.price)}</p>
      </div>
      <button
        type="button"
        onClick={onBuy}
        className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-white hover:opacity-90"
      >
        {t("buyNow")}
      </button>
    </div>
  );
}
