import {
  Monitor,
  ShoppingBag,
  UtensilsCrossed,
  Sofa,
  Coffee,
  Lamp,
  Shirt,
  Home,
  Heart,
  Dumbbell,
  BookOpen,
  Baby,
  Car,
  PawPrint,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type viMessages from "@/messages/vi.json";
import type { Category } from "@/lib/support";

/** Built-in product types that have a label under common.productType. */
export type ProductTypeKey = keyof (typeof viMessages)["common"]["productType"];

export interface CategoryChipData {
  /** Shown as is. A managed category's label comes from the DB. */
  label: string;
  /** Built-in list only: the chip shows common.productType.<labelKey> instead of label. */
  labelKey?: ProductTypeKey;
  slug: string;
  Icon: LucideIcon;
}

// Maps the iconName stored on a managed Category (admin picks these) to its
// Lucide component. Unknown names fall back to a shopping bag.
const CATEGORY_ICONS: Record<string, LucideIcon> = {
  Monitor,
  ShoppingBag,
  UtensilsCrossed,
  Sofa,
  Coffee,
  Lamp,
  Shirt,
  Home,
  Heart,
  Dumbbell,
  BookOpen,
  Baby,
  Car,
  PawPrint,
};

export function categoryIcon(name: string): LucideIcon {
  return CATEGORY_ICONS[name] ?? ShoppingBag;
}

// Turn managed categories into the chip shape the storefront renders. `slug` is
// the linked product `type` (exact-match key for /top/type/:type), falling back
// to the label.
export function toCategoryChips(cats: Category[]): CategoryChipData[] {
  return cats.map((c) => ({
    label: c.label,
    slug: c.productType || c.label,
    Icon: categoryIcon(c.iconName),
  }));
}

// `label` repeats the raw type for callers that do not read labelKey yet.
// i18n: drop label from the built-in list when search uses keys
function builtIn(slug: string, labelKey: ProductTypeKey, Icon: LucideIcon): CategoryChipData {
  return { label: slug, labelKey, slug, Icon };
}

// `slug` is the exact product `type` stored in the catalogue (the same set the
// seller create form offers in TYPE_OPTIONS). The storefront filters/chips pass
// it straight to `/api/products/top/type/:type`, which does an exact match — so
// these MUST stay in sync with the canonical seller taxonomy, not an invented
// retail one. Ordered populated-first.
export const BROWSE_CATEGORIES: CategoryChipData[] = [
  builtIn("Electronics", "electronics", Monitor), // i18n-ignore product type code
  builtIn("Fashion", "fashion", ShoppingBag), // i18n-ignore product type code
  builtIn("Kitchenware", "kitchenware", UtensilsCrossed), // i18n-ignore product type code
  builtIn("Decor", "decor", Sofa), // i18n-ignore product type code
  builtIn("Drinkware", "drinkware", Coffee), // i18n-ignore product type code
  builtIn("Lighting", "lighting", Lamp), // i18n-ignore product type code
  builtIn("Textiles", "textiles", Shirt), // i18n-ignore product type code
];
