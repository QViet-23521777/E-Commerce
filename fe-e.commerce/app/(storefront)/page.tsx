"use client";

import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import HeroBanner from "@/components/HeroBanner";
import FlashDealsSection from "@/components/FlashDealsSection";
import CategorySection from "@/components/CategorySection";
import CategoryChip from "@/components/CategoryChip";
import ProductCard from "@/components/ProductCard";
import ProductRail from "@/components/ProductRail";
import {
  BROWSE_CATEGORIES,
  toCategoryChips,
  type CategoryChipData,
  type ProductTypeKey,
} from "@/lib/homepage-data";
import { fetchCategories } from "@/lib/support";
import {
  fetchTopByType,
  fetchTopPurchases,
  fetchTopSale,
  type UIProduct,
} from "@/lib/products";
import { fetchHomeRecommendations } from "@/lib/recommendations";
import { trackActivity } from "@/lib/activity";
import { getUser } from "@/lib/auth";
import { useFormat } from "@/lib/useFormat";
import { FREE_SHIPPING_FROM } from "@/lib/formatCore";

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.05 } },
};

const fadeUp = {
  hidden: { opacity: 0, y: 12, scale: 0.98 },
  show: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { duration: 0.32, ease: EASE },
  },
};

// Must match the canonical product `type` values in the catalogue (see
// BROWSE_CATEGORIES). Lowercase retail slugs match nothing and render an empty
// "Shop by Category" section.
const FEATURED_TYPES = ["Electronics", "Fashion", "Kitchenware"] as const; // i18n-ignore product type codes
const FEATURED_TITLES: Record<(typeof FEATURED_TYPES)[number], ProductTypeKey> = {
  Electronics: "electronics",
  Fashion: "fashion",
  Kitchenware: "kitchenware",
};

export default function Home() {
  const t = useTranslations("home");
  const tCommon = useTranslations("common");
  const tType = useTranslations("common.productType");
  const format = useFormat();
  const [byType, setByType] = useState<Record<string, UIProduct[]>>({});
  const [justForYou, setJustForYou] = useState<UIProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState<CategoryChipData[]>(BROWSE_CATEGORIES);
  const [recommended, setRecommended] = useState<UIProduct[]>([]);
  const [recentlyViewed, setRecentlyViewed] = useState<UIProduct[]>([]);

  // Personalised rails (logged-in buyers only) — derived from the activity
  // pipeline. Best-effort: any failure just leaves the rail empty/hidden.
  useEffect(() => {
    const user = getUser();
    if (!user?.userId) return;
    let cancelled = false;
    (async () => {
      const rails = await fetchHomeRecommendations(12);
      if (cancelled) return;
      setRecommended(rails.recommended);
      setRecentlyViewed(rails.recentlyViewed);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Prefer the admin-managed categories; fall back to the static list.
      const cats = await fetchCategories().catch(() => []);
      if (!cancelled && cats.length) setCategories(toCategoryChips(cats));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [typeResults, purchases, sale] = await Promise.all([
          Promise.all(FEATURED_TYPES.map((type) => fetchTopByType(type, 4))),
          fetchTopPurchases(10),
          fetchTopSale(10),
        ]);
        if (cancelled) return;

        const map: Record<string, UIProduct[]> = {};
        FEATURED_TYPES.forEach((type, i) => (map[type] = typeResults[i]));
        setByType(map);

        // Mix best sellers and biggest discounts for "Just for You", dedupe.
        const seen = new Set<string>();
        const mix: UIProduct[] = [];
        for (const list of [purchases, sale]) {
          for (const p of list) {
            if (!seen.has(p.id)) {
              seen.add(p.id);
              mix.push(p);
            }
          }
        }
        setJustForYou(mix);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="min-h-screen bg-background font-sans">
      <div className="bg-deep-navy text-neon-cyan text-label-caps uppercase text-center py-2.5 tracking-widest overflow-hidden">
        <span>
          {tCommon("freeShippingFrom", { amount: format.price(FREE_SHIPPING_FROM) })} &nbsp;·&nbsp;{" "}
          {t("promo.dailyDeals")} &nbsp;·&nbsp; {t("promo.millions")}
        </span>
      </div>


      <main className="pb-20 space-y-8">
        <HeroBanner />

        <section className="max-w-[1280px] mx-auto px-10">
          <div className="flex items-center gap-3 mb-5">
            <div className="h-px w-8 bg-primary flex-shrink-0" />
            <h2 className="text-headline-md font-bold text-deep-navy uppercase tracking-tight">
              {t("browseCategories")}
            </h2>
          </div>
          <div
            className="flex gap-7 overflow-x-auto pb-2"
            style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
          >
            {categories.map((cat) => (
              <CategoryChip
                key={cat.slug}
                label={cat.label}
                labelKey={cat.labelKey}
                slug={cat.slug}
                Icon={cat.Icon}
              />
            ))}
          </div>
        </section>

        <FlashDealsSection />

        <ProductRail
          title={t("recommended.title")}
          subtitle={t("recommended.subtitle")}
          products={recommended}
          onProductClick={(id) => trackActivity("click", { productId: id })}
        />

        <ProductRail
          title={t("recentlyViewed.title")}
          subtitle={t("recentlyViewed.subtitle")}
          products={recentlyViewed}
        />

        <section className="max-w-[1280px] mx-auto px-10 space-y-5">
          <div className="flex items-center gap-3">
            <div className="h-px w-8 bg-primary flex-shrink-0" />
            <h2 className="text-headline-md font-bold text-deep-navy uppercase tracking-tight">
              {t("shopByCategory")}
            </h2>
          </div>
          {FEATURED_TYPES.map((type) => {
            const products = byType[type] ?? [];
            if (loading && products.length === 0) {
              return <CategorySkeleton key={type} title={tType(FEATURED_TITLES[type])} />;
            }
            if (products.length === 0) return null;
            return (
              <CategorySection
                key={type}
                title={tType(FEATURED_TITLES[type])}
                slug={type}
                products={products}
              />
            );
          })}
        </section>

        <section className="max-w-[1280px] mx-auto px-10">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-3">
              <div className="h-px w-8 bg-primary flex-shrink-0" />
              <h2 className="text-headline-md font-bold text-deep-navy uppercase tracking-tight">
                {t("justForYou.title")}
              </h2>
            </div>
            <span className="text-label-caps text-on-surface-variant tracking-widest">
              {t("justForYou.subtitle")}
            </span>
          </div>

          {loading && justForYou.length === 0 ? (
            <GridSkeleton count={10} />
          ) : (
            <motion.div
              variants={stagger}
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, margin: "-60px" }}
              className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4"
            >
              {justForYou.map((product) => (
                <motion.div key={product.id} variants={fadeUp}>
                  <ProductCard {...product} />
                </motion.div>
              ))}
            </motion.div>
          )}
        </section>
      </main>

    </div>
  );
}

function CategorySkeleton({ title }: { title: string }) {
  return (
    <div>
      <div className="flex items-center gap-3 mb-4">
        <div className="h-px w-8 bg-primary flex-shrink-0" />
        <h2 className="text-headline-md font-bold text-deep-navy uppercase tracking-tight">
          {title}
        </h2>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <SkeletonCard key={i} />
        ))}
      </div>
    </div>
  );
}

function GridSkeleton({ count }: { count: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonCard key={i} />
      ))}
    </div>
  );
}

function SkeletonCard() {
  return (
    <div className="border border-deep-navy/20 bg-white rounded-xl overflow-hidden">
      <div className="aspect-square bg-surface-container-low animate-pulse" />
      <div className="p-4 space-y-2">
        <div className="h-3 bg-surface-container-high rounded animate-pulse w-3/4" />
        <div className="h-4 bg-surface-container-high rounded animate-pulse w-1/2" />
      </div>
    </div>
  );
}
