"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { motion, AnimatePresence } from "motion/react";
import {
  Plus,
  Ticket,
  Trash2,
  Edit2,
  X,
  Copy,
  Check,
  Calendar,
  Tag,
  ShoppingBag,
  RotateCcw,
} from "lucide-react";
import {
  fetchMyVouchers,
  createVoucher,
  updateVoucher,
  deleteVoucher,
  type Promotion,
  type VoucherInput,
} from "@/lib/promotions";
import { useFormat } from "@/lib/useFormat";
import { computeVoucherStatus, OPEN_ENDED, type VoucherStatus } from "@/lib/voucherStatus";

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

type VoucherType = "percent" | "fixed";

interface Voucher {
  id: string;
  code: string;
  type: VoucherType;
  value: number;
  minOrder: number;
  appliesTo: "all" | string[];
  validFrom: string;
  validUntil: string;
  usageLimit: number | null;
  usedCount: number;
  status: VoucherStatus;
  liveSessionId: string | null;
}

// Backend promotion → the UI's Voucher shape.
function toVoucher(p: Promotion): Voucher {
  const validFrom = (p.startDate ?? "").slice(0, 10);
  const rawUntil = (p.endDate ?? "").slice(0, 10);
  const validUntil = rawUntil === OPEN_ENDED ? "" : rawUntil;
  return {
    id: p.id,
    code: p.code,
    type: p.discountType === "percentage" ? "percent" : "fixed",
    value: p.discountValue,
    minOrder: p.minOrderAmount ?? 0,
    appliesTo: p.productIds && p.productIds.length ? p.productIds : "all",
    validFrom,
    validUntil,
    usageLimit: p.usageLimit ?? null,
    usedCount: p.usedCount ?? 0,
    status: computeVoucherStatus(p.active, validFrom, rawUntil),
    liveSessionId: p.liveSessionId ?? null,
  };
}

// UI drawer form → the backend create/update payload.
function toVoucherInput(d: DrawerVoucher): VoucherInput {
  const code = d.code.trim().toUpperCase();
  const productIds =
    d.appliesTo.trim().toLowerCase() === "all" || d.appliesTo.trim() === ""
      ? []
      : d.appliesTo
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
  return {
    code,
    title: code, // the form has no separate title; the code doubles as it.
    discountType: d.type === "percent" ? "percentage" : "fixed",
    discountValue: parseFloat(d.value) || 0,
    minOrderAmount: parseFloat(d.minOrder) || 0,
    startDate: new Date(`${d.validFrom}T00:00:00`).toISOString(),
    endDate: new Date(
      `${d.validUntil || OPEN_ENDED}T23:59:59`,
    ).toISOString(),
    usageLimit: d.usageLimit ? parseInt(d.usageLimit) : null,
    productIds,
  };
}

type TabId = VoucherStatus;
const TAB_IDS: TabId[] = ["active", "scheduled", "expired"];

// Form problems are stored as a code and translated at render; a message
// from the server is shown as received.
type FormError = { code: "codeAndValueRequired" | "startRequired" | "codeInUse" | "saveFailed" } | { message: string };
type LoadError = { code: "loadFailed" } | { message: string };

interface DrawerVoucher {
  id?: string;
  code: string;
  type: VoucherType;
  value: string;
  minOrder: string;
  appliesTo: string;
  validFrom: string;
  validUntil: string;
  usageLimit: string;
}

const EMPTY_DRAWER: DrawerVoucher = {
  code: "",
  type: "percent",
  value: "",
  minOrder: "0",
  appliesTo: "all",
  validFrom: new Date().toISOString().slice(0, 10),
  validUntil: "",
  usageLimit: "",
};

function generateCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // i18n-ignore voucher code alphabet
  return Array.from({ length: 8 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
}

export default function VouchersPage() {
  const t = useTranslations("shop.vouchers");
  const tCommon = useTranslations("common");
  const f = useFormat();
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>("active");
  const [showDrawer, setShowDrawer] = useState(false);
  const [drawerVoucher, setDrawerVoucher] = useState<DrawerVoucher>(EMPTY_DRAWER);
  const [drawerSaved, setDrawerSaved] = useState(false);
  const [drawerError, setDrawerError] = useState<FormError | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function loadVouchers() {
    setLoadError(null);
    try {
      const promos = await fetchMyVouchers();
      setVouchers(promos.map(toVoucher));
    } catch (err) {
      const e = err as { message?: string };
      setLoadError(e?.message ? { message: e.message } : { code: "loadFailed" });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadVouchers();
  }, []);

  function copyCode(id: string, code: string) {
    navigator.clipboard.writeText(code).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  function openCreate() {
    setDrawerVoucher(EMPTY_DRAWER);
    setDrawerSaved(false);
    setDrawerError(null);
    setShowDrawer(true);
  }

  function openEdit(v: Voucher) {
    setDrawerVoucher({
      id: v.id,
      code: v.code,
      type: v.type,
      value: String(v.value),
      minOrder: String(v.minOrder),
      appliesTo: v.appliesTo === "all" ? "all" : (v.appliesTo as string[]).join(", "),
      validFrom: v.validFrom,
      validUntil: v.validUntil,
      usageLimit: v.usageLimit ? String(v.usageLimit) : "",
    });
    setDrawerSaved(false);
    setDrawerError(null);
    setShowDrawer(true);
  }

  async function handleSave() {
    if (!drawerVoucher.code || !drawerVoucher.value) {
      setDrawerError({ code: "codeAndValueRequired" });
      return;
    }
    if (!drawerVoucher.validFrom) {
      setDrawerError({ code: "startRequired" });
      return;
    }
    setDrawerError(null);
    setSaving(true);
    try {
      const payload = toVoucherInput(drawerVoucher);
      if (drawerVoucher.id) {
        await updateVoucher(drawerVoucher.id, payload);
      } else {
        await createVoucher(payload);
      }
      await loadVouchers();
      setDrawerSaved(true);
      setTimeout(() => setShowDrawer(false), 700);
    } catch (err) {
      const e = err as { status?: number; message?: string; errors?: string[] };
      const serverMessage = e?.errors?.[0] ?? e?.message;
      setDrawerError(
        e?.status === 409
          ? { code: "codeInUse" }
          : serverMessage
          ? { message: serverMessage }
          : { code: "saveFailed" },
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteId) return;
    setDeleting(true);
    try {
      await deleteVoucher(deleteId);
      setVouchers((prev) => prev.filter((v) => v.id !== deleteId));
      setDeleteId(null);
    } catch {
      /* keep the dialog open on failure */
    } finally {
      setDeleting(false);
    }
  }

  const filtered = vouchers.filter((v) => v.status === activeTab);

  const errorText = (e: FormError | LoadError) =>
    "message" in e ? e.message : t(`errors.${e.code}`);

  // Dates arrive as "YYYY-MM-DD"; anything unparseable is shown as it came.
  const showDate = (d: string) => (d && !Number.isNaN(new Date(d).getTime()) ? f.date(d) : d);

  const tabCounts = (id: TabId) => vouchers.filter((v) => v.status === id).length;

  return (
    <>
      <div className="p-6 lg:p-8 max-w-[900px] mx-auto w-full">
        {/* Header */}
        <div className="flex items-start justify-between flex-wrap gap-4 mb-6">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <div className="h-px w-5 bg-primary-container" />
              <p className="text-label-caps text-primary">{t("eyebrow")}</p>
            </div>
            <h1 className="text-2xl font-bold text-deep-navy tracking-tight">
              {t("title")}
            </h1>
          </div>
          <button
            onClick={openCreate}
            className="flex items-center gap-2 h-10 px-5 bg-primary-container text-deep-navy text-sm font-bold rounded-xl border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all"
          >
            <Plus className="w-4 h-4" />
            {t("create")}
          </button>
        </div>

        {/* Tab bar */}
        <div className="flex bg-white border-2 border-deep-navy rounded-xl overflow-hidden mb-5">
          {TAB_IDS.map((tab) => {
            const count = tabCounts(tab);
            const active = activeTab === tab;
            return (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`flex-1 flex items-center justify-center gap-2 py-2.5 text-xs font-bold transition-all duration-150 ${
                  active
                    ? "bg-deep-navy text-white"
                    : "text-on-surface-variant hover:text-deep-navy hover:bg-surface-container-low"
                }`}
              >
                {t(`status.${tab}`)}
                {count > 0 && (
                  <span
                    className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold ${
                      active ? "bg-white/20 text-white" : "bg-surface-container text-on-surface-variant"
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Voucher list */}
        {loading ? (
          <div className="bg-white border-2 border-deep-navy rounded-xl py-16 flex flex-col items-center text-center">
            <Ticket className="w-10 h-10 text-outline mb-3 animate-pulse" />
            <p className="text-sm text-on-surface-variant">{t("loading")}</p>
          </div>
        ) : loadError ? (
          <div className="bg-white border-2 border-error/40 rounded-xl py-16 flex flex-col items-center text-center">
            <Ticket className="w-10 h-10 text-error/60 mb-3" />
            <p className="font-semibold text-error">{errorText(loadError)}</p>
            <button
              onClick={() => { setLoading(true); loadVouchers(); }}
              className="mt-3 text-sm font-semibold text-primary hover:underline"
            >
              {tCommon("retry")}
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-white border-2 border-deep-navy rounded-xl py-16 flex flex-col items-center text-center">
            <Ticket className="w-10 h-10 text-outline mb-3" />
            <p className="font-semibold text-on-surface">{t(`empty.${activeTab}.title`)}</p>
            <p className="text-sm text-on-surface-variant mt-1">
              {t(`empty.${activeTab}.hint`)}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <AnimatePresence initial={false}>
              {filtered.map((voucher) => {
                const copied = copiedId === voucher.id;
                const usagePct =
                  voucher.usageLimit
                    ? Math.round((voucher.usedCount / voucher.usageLimit) * 100)
                    : null;

                return (
                  <motion.div
                    key={voucher.id}
                    layout
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                    transition={{ duration: 0.25, ease: EASE }}
                    className={`bg-white border-2 border-deep-navy rounded-xl overflow-hidden ${
                      voucher.status === "expired" ? "opacity-60" : ""
                    }`}
                  >
                    {/* Top accent */}
                    <div
                      className={`h-1 ${
                        voucher.status === "active"
                          ? "bg-primary-container"
                          : voucher.status === "scheduled"
                          ? "bg-amber-400"
                          : "bg-surface-container-high"
                      }`}
                    />

                    <div className="p-5">
                      <div className="flex items-start justify-between gap-4 flex-wrap">
                        {/* Left: code + discount */}
                        <div className="flex items-center gap-4">
                          <div className="relative">
                            <div className="bg-deep-navy text-primary-container px-4 py-2 rounded-lg font-mono text-lg font-bold tracking-widest">
                              {voucher.code}
                            </div>
                            {voucher.liveSessionId && (
                              <span className="absolute -top-2 -right-2 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                {t("live")}
                              </span>
                            )}
                          </div>
                          <div>
                            <p className="text-xl font-bold text-deep-navy tracking-tight">
                              {voucher.type === "percent"
                                ? t("percentOff", { value: f.number(voucher.value) })
                                : t("fixedOff", { amount: f.price(voucher.value) })}
                            </p>
                            <p className="text-xs text-on-surface-variant">
                              {voucher.minOrder > 0
                                ? t("minOrder", { amount: f.price(voucher.minOrder) })
                                : t("noMinimum")}
                            </p>
                          </div>
                        </div>

                        {/* Right: actions */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => copyCode(voucher.id, voucher.code)}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-outline-variant text-xs font-semibold text-on-surface-variant hover:border-deep-navy hover:text-deep-navy transition-colors"
                          >
                            <AnimatePresence mode="wait">
                              {copied ? (
                                <motion.span
                                  key="check"
                                  initial={{ opacity: 0, scale: 0.8 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  exit={{ opacity: 0 }}
                                  className="flex items-center gap-1 text-primary"
                                >
                                  <Check className="w-3 h-3" /> {t("copied")}
                                </motion.span>
                              ) : (
                                <motion.span
                                  key="copy"
                                  initial={{ opacity: 0 }}
                                  animate={{ opacity: 1 }}
                                  exit={{ opacity: 0 }}
                                  className="flex items-center gap-1"
                                >
                                  <Copy className="w-3 h-3" /> {t("copy")}
                                </motion.span>
                              )}
                            </AnimatePresence>
                          </button>

                          {voucher.status !== "expired" && (
                            <button
                              onClick={() => openEdit(voucher)}
                              aria-label={t("edit")}
                              title={t("edit")}
                              className="p-1.5 rounded-lg text-on-surface-variant hover:text-deep-navy hover:bg-surface-container transition-colors"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => setDeleteId(voucher.id)}
                            aria-label={t("delete")}
                            title={t("delete")}
                            className="p-1.5 rounded-lg text-on-surface-variant hover:text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Perforated divider */}
                      <div className="my-4 border-t-2 border-dashed border-outline-variant" />

                      {/* Meta row */}
                      <div className="flex flex-wrap items-center gap-4 text-xs text-on-surface-variant">
                        <span className="flex items-center gap-1.5">
                          <ShoppingBag className="w-3.5 h-3.5 text-outline" />
                          {voucher.appliesTo === "all"
                            ? t("allProducts")
                            : Array.isArray(voucher.appliesTo)
                            ? (voucher.appliesTo as string[]).join(", ")
                            : voucher.appliesTo}
                        </span>
                        <span className="flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-outline" />
                          {showDate(voucher.validFrom)} – {voucher.validUntil ? showDate(voucher.validUntil) : "∞"}
                        </span>
                        <span className="flex items-center gap-1.5">
                          <Tag className="w-3.5 h-3.5 text-outline" />
                          {voucher.usageLimit
                            ? t("usedOfLimit", {
                                used: f.number(voucher.usedCount),
                                limit: f.number(voucher.usageLimit),
                              })
                            : t("usedUnlimited", { used: f.number(voucher.usedCount) })}
                        </span>
                      </div>

                      {/* Usage bar */}
                      {usagePct !== null && (
                        <div className="mt-3">
                          <div className="h-1.5 bg-surface-container-high rounded-full overflow-hidden">
                            <motion.div
                              initial={{ width: 0 }}
                              animate={{ width: `${usagePct}%` }}
                              transition={{ duration: 0.7, ease: EASE, delay: 0.1 }}
                              className={`h-full rounded-full ${
                                usagePct >= 90
                                  ? "bg-red-500"
                                  : usagePct >= 60
                                  ? "bg-amber-400"
                                  : "bg-primary-container"
                              }`}
                            />
                          </div>
                          <p className="text-[10px] text-on-surface-variant mt-1">
                            {t("usageReached", { percent: f.number(usagePct) })}
                          </p>
                        </div>
                      )}
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
      </div>

      {/* Delete confirm */}
      <AnimatePresence>
        {deleteId && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-40 bg-black/40"
              onClick={() => setDeleteId(null)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.2, ease: EASE }}
              className="fixed z-50 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-white border-2 border-deep-navy rounded-2xl p-6 w-[340px]"
            >
              <div className="w-10 h-10 bg-red-50 border border-red-200 rounded-xl flex items-center justify-center mb-4">
                <Trash2 className="w-5 h-5 text-red-600" />
              </div>
              <h3 className="font-bold text-deep-navy mb-1">{t("deleteTitle")}</h3>
              <p className="text-sm text-on-surface-variant mb-5">
                {t("deleteBody")}
              </p>
              <div className="flex gap-3">
                <button
                  onClick={() => setDeleteId(null)}
                  className="flex-1 h-10 border-2 border-deep-navy/20 rounded-xl text-sm font-semibold text-on-surface-variant hover:border-deep-navy transition-colors"
                >
                  {tCommon("cancel")}
                </button>
                <button
                  onClick={handleDelete}
                  disabled={deleting}
                  className="flex-1 h-10 bg-red-600 text-white text-sm font-bold rounded-xl hover:bg-red-700 active:scale-[0.97] transition-all disabled:opacity-60"
                >
                  {deleting ? t("deleting") : t("deleteConfirm")}
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Create / Edit drawer */}
      <AnimatePresence>
        {showDrawer && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-40 bg-black/40"
              onClick={() => setShowDrawer(false)}
            />
            <motion.aside
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ duration: 0.35, ease: EASE }}
              className="fixed top-0 right-0 z-50 h-full w-full sm:w-[460px] bg-white border-l-2 border-deep-navy flex flex-col"
            >
              <div className="flex items-center justify-between px-6 py-5 border-b-2 border-deep-navy shrink-0">
                <div>
                  <p className="text-label-caps text-primary mb-0.5">
                    {drawerVoucher.id ? t("drawer.editEyebrow") : t("drawer.createEyebrow")}
                  </p>
                  <h2 className="font-bold text-deep-navy">
                    {drawerVoucher.id ? t("drawer.editTitle") : t("drawer.newTitle")}
                  </h2>
                </div>
                <button
                  onClick={() => setShowDrawer(false)}
                  aria-label={tCommon("close")}
                  className="p-2 rounded-lg text-on-surface-variant hover:text-deep-navy hover:bg-surface-container transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
                {/* Code */}
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-[0.12em] text-on-surface-variant mb-2">
                    {t("drawer.code")}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={drawerVoucher.code}
                      onChange={(e) =>
                        setDrawerVoucher((p) => ({
                          ...p,
                          code: e.target.value.toUpperCase(),
                        }))
                      }
                      placeholder={t("drawer.codePlaceholder")}
                      maxLength={20}
                      className="flex-1 h-11 px-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface font-mono placeholder:text-outline focus:border-primary-container outline-none transition-colors uppercase"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDrawerVoucher((p) => ({ ...p, code: generateCode() }))
                      }
                      className="shrink-0 flex items-center gap-1.5 px-3 h-11 border-2 border-deep-navy/20 rounded-xl text-xs font-semibold text-on-surface-variant hover:border-deep-navy transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      {t("drawer.auto")}
                    </button>
                  </div>
                </div>

                {/* Discount type + value */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-[0.12em] text-on-surface-variant mb-2">
                      {t("drawer.type")}
                    </label>
                    <select
                      value={drawerVoucher.type}
                      onChange={(e) =>
                        setDrawerVoucher((p) => ({
                          ...p,
                          type: e.target.value as VoucherType,
                        }))
                      }
                      className="block w-full h-11 px-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface focus:border-primary-container outline-none appearance-none"
                    >
                      <option value="percent">{t("drawer.percent")}</option>
                      <option value="fixed">{t("drawer.fixed")}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-[0.12em] text-on-surface-variant mb-2">
                      {t("drawer.value")}
                    </label>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-outline text-sm font-bold">
                        {drawerVoucher.type === "percent" ? "%" : "₫"}
                      </span>
                      <input
                        type="number"
                        min={0}
                        max={drawerVoucher.type === "percent" ? 100 : undefined}
                        value={drawerVoucher.value}
                        onChange={(e) =>
                          setDrawerVoucher((p) => ({ ...p, value: e.target.value }))
                        }
                        placeholder="0"
                        className="block w-full h-11 pl-8 pr-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface focus:border-primary-container outline-none transition-colors"
                      />
                    </div>
                  </div>
                </div>

                {/* Min order */}
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-[0.12em] text-on-surface-variant mb-2">
                    {t("drawer.minOrder")}
                    <span className="ml-2 font-normal text-outline normal-case tracking-normal">
                      {t("drawer.minOrderHint")}
                    </span>
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={drawerVoucher.minOrder}
                    onChange={(e) =>
                      setDrawerVoucher((p) => ({ ...p, minOrder: e.target.value }))
                    }
                    className="block w-full h-11 px-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface focus:border-primary-container outline-none transition-colors"
                  />
                </div>

                {/* Applies to */}
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-[0.12em] text-on-surface-variant mb-2">
                    {t("drawer.appliesTo")}
                  </label>
                  <input
                    type="text"
                    value={drawerVoucher.appliesTo}
                    onChange={(e) =>
                      setDrawerVoucher((p) => ({ ...p, appliesTo: e.target.value }))
                    }
                    placeholder={t("drawer.appliesToPlaceholder")}
                    className="block w-full h-11 px-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors"
                  />
                  <p className="text-[10px] text-on-surface-variant mt-1.5">
                    {t("drawer.appliesToHint")}
                  </p>
                </div>

                {/* Date range */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-[0.12em] text-on-surface-variant mb-2">
                      {t("drawer.validFrom")}
                    </label>
                    <input
                      type="date"
                      value={drawerVoucher.validFrom}
                      onChange={(e) =>
                        setDrawerVoucher((p) => ({ ...p, validFrom: e.target.value }))
                      }
                      className="block w-full h-11 px-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface focus:border-primary-container outline-none transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-[0.12em] text-on-surface-variant mb-2">
                      {t("drawer.validUntil")}
                      <span className="ml-2 font-normal text-outline normal-case tracking-normal">
                        {t("drawer.optional")}
                      </span>
                    </label>
                    <input
                      type="date"
                      value={drawerVoucher.validUntil}
                      onChange={(e) =>
                        setDrawerVoucher((p) => ({ ...p, validUntil: e.target.value }))
                      }
                      className="block w-full h-11 px-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface focus:border-primary-container outline-none transition-colors"
                    />
                  </div>
                </div>

                {/* Usage limit */}
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-[0.12em] text-on-surface-variant mb-2">
                    {t("drawer.usageLimit")}
                    <span className="ml-2 font-normal text-outline normal-case tracking-normal">
                      {t("drawer.usageLimitHint")}
                    </span>
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={drawerVoucher.usageLimit}
                    onChange={(e) =>
                      setDrawerVoucher((p) => ({ ...p, usageLimit: e.target.value }))
                    }
                    placeholder={t("drawer.usageLimitPlaceholder")}
                    className="block w-full h-11 px-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors"
                  />
                </div>
              </div>

              {/* Footer */}
              <div className="border-t-2 border-deep-navy px-6 py-4 shrink-0 bg-white">
                {drawerError && (
                  <p className="text-xs font-medium text-error mb-3">{errorText(drawerError)}</p>
                )}
                <div className="flex gap-3">
                  <button
                    onClick={() => setShowDrawer(false)}
                    className="flex-1 h-11 border-2 border-deep-navy/20 rounded-xl text-sm font-semibold text-on-surface-variant hover:border-deep-navy transition-colors"
                  >
                    {tCommon("cancel")}
                  </button>
                  <motion.button
                    onClick={handleSave}
                    disabled={saving}
                    animate={
                      drawerSaved
                        ? { backgroundColor: "#001a41" }
                        : { backgroundColor: "#00f3ff" }
                    }
                    transition={{ duration: 0.25, ease: EASE }}
                    className="flex-1 h-11 rounded-xl text-sm font-bold border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all disabled:opacity-70"
                  >
                    <AnimatePresence mode="wait">
                      {drawerSaved ? (
                        <motion.span
                          key="saved"
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0 }}
                          className="flex items-center justify-center gap-2 text-primary-container"
                        >
                          <Check className="w-4 h-4" />
                          {drawerVoucher.id ? t("drawer.saved") : t("drawer.created")}
                        </motion.span>
                      ) : (
                        <motion.span
                          key="save"
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0 }}
                          className="text-deep-navy"
                        >
                          {saving
                            ? tCommon("saving")
                            : drawerVoucher.id
                            ? t("drawer.saveChanges")
                            : t("create")}
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </motion.button>
                </div>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
