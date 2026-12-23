"use client";

import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { useTranslations } from "next-intl";
import {
  Monitor,
  ShoppingBag,
  UtensilsCrossed,
  Home,
  Heart,
  Dumbbell,
  BookOpen,
  Baby,
  Car,
  PawPrint,
  Plus,
  Pencil,
  Trash2,
  CheckCircle2,
  ChevronRight,
} from "lucide-react";
import {
  fetchCategories,
  createCategory,
  updateCategory,
  deleteCategory,
  type Category,
} from "@/lib/support";

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

const ICON_OPTIONS = [
  { name: "Monitor", Icon: Monitor }, // i18n-ignore icon name
  { name: "ShoppingBag", Icon: ShoppingBag }, // i18n-ignore icon name
  { name: "UtensilsCrossed", Icon: UtensilsCrossed }, // i18n-ignore icon name
  { name: "Home", Icon: Home }, // i18n-ignore icon name
  { name: "Heart", Icon: Heart }, // i18n-ignore icon name
  { name: "Dumbbell", Icon: Dumbbell }, // i18n-ignore icon name
  { name: "BookOpen", Icon: BookOpen }, // i18n-ignore icon name
  { name: "Baby", Icon: Baby }, // i18n-ignore icon name
  { name: "Car", Icon: Car }, // i18n-ignore icon name
  { name: "PawPrint", Icon: PawPrint }, // i18n-ignore icon name
];

function getIcon(name: string) {
  return ICON_OPTIONS.find((o) => o.name === name)?.Icon ?? Monitor;
}

function slugify(s: string) {
  return s.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
}

type SaveError = { fallback: "saveFailed" | "deleteFailed" } | { message: string };

export default function CategoriesPage() {
  const t = useTranslations("admin.categories");
  const tc = useTranslations("common");
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Category | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SaveError | null>(null);

  const [formName, setFormName] = useState("");
  const [formType, setFormType] = useState("");
  const [formIcon, setFormIcon] = useState("Monitor"); // i18n-ignore icon name

  async function refresh() {
    const cats = await fetchCategories();
    setCategories(cats);
    return cats;
  }

  useEffect(() => {
    (async () => {
      try {
        await refresh();
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  function openEdit(cat: Category) {
    setSelected(cat);
    setIsNew(false);
    setFormName(cat.label);
    setFormType(cat.productType);
    setFormIcon(cat.iconName);
    setSaved(false);
    setError(null);
  }

  function openNew() {
    setSelected(null);
    setIsNew(true);
    setFormName("");
    setFormType("");
    setFormIcon("Monitor"); // i18n-ignore icon name
    setSaved(false);
    setError(null);
  }

  async function handleSave() {
    if (!formName.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (isNew) {
        const created = await createCategory({
          label: formName.trim(),
          productType: formType.trim() || formName.trim(),
          iconName: formIcon,
          order: categories.length,
        });
        await refresh();
        setIsNew(false);
        setSelected(created);
      } else if (selected) {
        const updated = await updateCategory(selected.id, {
          label: formName.trim(),
          productType: formType.trim() || formName.trim(),
          iconName: formIcon,
        });
        await refresh();
        setSelected(updated);
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      const msg = (e as { message?: string })?.message;
      setError(msg ? { message: msg } : { fallback: "saveFailed" });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    setBusy(true);
    setError(null);
    try {
      await deleteCategory(id);
      setCategories((prev) => prev.filter((c) => c.id !== id));
      if (selected?.id === id) {
        setSelected(null);
        setIsNew(false);
      }
    } catch {
      setError({ fallback: "deleteFailed" });
    } finally {
      setBusy(false);
    }
  }

  const showForm = isNew || selected !== null;
  const previewSlug = formName ? slugify(formName) : "slug";

  return (
    <div className="p-6 lg:p-8 max-w-[1200px] mx-auto w-full">
      {/* Header */}
      <div className="mb-6">
        <div className="flex items-center gap-2 mb-1">
          <div className="h-px w-5 bg-red-400" />
          <p className="text-label-caps text-red-500">{t("eyebrow")}</p>
        </div>
        <h1 className="text-2xl font-bold text-deep-navy tracking-tight">{t("title")}</h1>
        <p className="text-sm text-on-surface-variant mt-0.5">{t("subtitle")}</p>
      </div>

      <div className="grid lg:grid-cols-5 gap-5">
        {/* Category tree */}
        <div className="lg:col-span-2 bg-white border-2 border-deep-navy rounded-xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-3.5 border-b-2 border-deep-navy bg-surface-container-low">
            <h2 className="font-bold text-deep-navy text-sm">{t("listTitle")}</h2>
            <button
              onClick={openNew}
              className="flex items-center gap-1.5 text-xs font-bold text-white bg-deep-navy px-3 py-1.5 rounded-xl hover:bg-primary transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> {t("add")}
            </button>
          </div>
          <div className="divide-y divide-outline-variant">
            {loading ? (
              <div className="px-5 py-8 text-center text-sm text-on-surface-variant">{tc("loading")}</div>
            ) : categories.length === 0 ? (
              <div className="px-5 py-8 text-center text-sm text-on-surface-variant">{t("empty")}</div>
            ) : (
              categories.map((cat) => {
                const Icon = getIcon(cat.iconName);
                const isActive = selected?.id === cat.id;
                return (
                  <div
                    key={cat.id}
                    className={`flex items-center gap-3 px-5 py-3 cursor-pointer transition-colors group ${
                      isActive ? "bg-primary-container/20 border-l-4 border-primary-container" : "hover:bg-surface-container-low border-l-4 border-transparent"
                    }`}
                    onClick={() => openEdit(cat)}
                  >
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                      isActive ? "bg-primary-container/30 border-primary-container" : "bg-surface-container border-outline-variant"
                    }`}>
                      <Icon className={`w-4 h-4 ${isActive ? "text-deep-navy" : "text-on-surface-variant"}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm font-semibold truncate ${isActive ? "text-deep-navy" : "text-on-surface"}`}>{cat.label}</p>
                      <p className="text-[10px] text-on-surface-variant truncate">
                        {cat.productType ? `→ ${cat.productType}` : t("noLinkedType")}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => openEdit(cat)}
                        aria-label={t("editAria")}
                        className="p-1.5 hover:bg-surface-container rounded-lg text-on-surface-variant hover:text-deep-navy transition-colors"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => handleDelete(cat.id)}
                        aria-label={t("deleteAria")}
                        disabled={busy}
                        className="p-1.5 hover:bg-red-50 rounded-lg text-on-surface-variant hover:text-red-500 transition-colors disabled:opacity-40"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                    {isActive && <ChevronRight className="w-3.5 h-3.5 text-deep-navy/60 shrink-0" />}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Edit / create form */}
        <div className="lg:col-span-3">
          <AnimatePresence mode="wait">
            {showForm ? (
              <motion.div
                key={isNew ? "new" : selected?.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.25, ease: EASE }}
                className="bg-white border-2 border-deep-navy rounded-xl overflow-hidden"
              >
                <div className="flex items-center justify-between px-6 py-4 border-b-2 border-deep-navy bg-surface-container-low">
                  <h2 className="font-bold text-deep-navy text-sm">
                    {isNew ? t("newTitle") : t("editTitle", { name: selected?.label ?? "" })}
                  </h2>
                  {saved && (
                    <motion.span
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0 }}
                      className="flex items-center gap-1.5 text-xs font-bold text-primary bg-primary/10 border border-primary/20 px-2.5 py-1 rounded-full"
                    >
                      <CheckCircle2 className="w-3 h-3" /> {t("savedBadge")}
                    </motion.span>
                  )}
                </div>

                <div className="p-6 space-y-5">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                      {t("nameLabel")}
                    </label>
                    <input
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      placeholder={t("namePlaceholder")}
                      className="block w-full h-11 px-4 border-2 border-deep-navy/30 rounded-xl bg-white text-sm focus:border-primary-container outline-none transition-colors"
                    />
                    <p className="text-[10px] text-on-surface-variant mt-1.5">
                      {t.rich("slugHint", {
                        slug: previewSlug,
                        strong: (chunks) => <strong>{chunks}</strong>,
                      })}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                      {t("typeLabel")}
                    </label>
                    <input
                      value={formType}
                      onChange={(e) => setFormType(e.target.value)}
                      placeholder={t("typePlaceholder")}
                      className="block w-full h-11 px-4 border-2 border-deep-navy/30 rounded-xl bg-white text-sm focus:border-primary-container outline-none transition-colors"
                    />
                    <p className="text-[10px] text-on-surface-variant mt-1.5">
                      {t.rich("typeHint", {
                        type: formType || t("typeFallback"),
                        strong: (chunks) => <strong>{chunks}</strong>,
                        code: (chunks) => <code>{chunks}</code>,
                      })}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-[0.1em] text-deep-navy mb-2">
                      {t("iconLabel")}
                    </label>
                    <div className="grid grid-cols-5 gap-2">
                      {ICON_OPTIONS.map(({ name, Icon }) => (
                        <button
                          key={name}
                          type="button"
                          onClick={() => setFormIcon(name)}
                          className={`flex flex-col items-center gap-1.5 p-2.5 rounded-xl border-2 transition-all ${
                            formIcon === name
                              ? "border-primary-container bg-primary-container/20"
                              : "border-outline-variant bg-white hover:border-deep-navy"
                          }`}
                        >
                          <Icon className={`w-4 h-4 ${formIcon === name ? "text-deep-navy" : "text-on-surface-variant"}`} />
                          <span className="text-[8px] font-medium text-on-surface-variant truncate w-full text-center">{name}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {error && (
                    <p className="text-sm font-semibold text-red-600">
                      {"message" in error ? error.message : t(error.fallback)}
                    </p>
                  )}

                  <div className="flex gap-3 pt-2">
                    <button
                      onClick={handleSave}
                      disabled={!formName.trim() || busy}
                      className="flex-1 h-10 bg-primary-container text-deep-navy text-sm font-bold rounded-xl border-2 border-transparent hover:border-deep-navy disabled:opacity-40 transition-all"
                    >
                      {busy ? tc("saving") : isNew ? t("create") : t("saveChanges")}
                    </button>
                    <button
                      onClick={() => { setSelected(null); setIsNew(false); }}
                      className="px-4 h-10 bg-white text-on-surface-variant text-sm font-bold rounded-xl border-2 border-outline-variant hover:border-deep-navy transition-all"
                    >
                      {tc("cancel")}
                    </button>
                  </div>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="empty"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex flex-col items-center justify-center h-64 bg-white border-2 border-dashed border-outline-variant rounded-xl text-center p-6"
              >
                <p className="text-sm font-medium text-on-surface-variant">{t("selectPrompt")}</p>
                <p className="text-xs text-outline mt-1">{t("selectHint")}</p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
