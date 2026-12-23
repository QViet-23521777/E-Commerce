"use client";

import { useState, useEffect } from "react";
import { motion } from "motion/react";
import { useTranslations } from "next-intl";
import {
  Store,
  Camera,
  Mail,
  Phone,
  MapPin,
  Globe,
  Clock,
  FileText,
  Save,
  Check,
  Star,
  ShieldCheck,
  Loader2,
} from "lucide-react";
import { getUser } from "@/lib/auth";
import { fetchMyProfile, updateMyProfile } from "@/lib/user";
import { fetchSellerProfile, updateSellerProfile } from "@/lib/seller";
import TwoFactorToggle from "@/components/TwoFactorToggle";

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];

type TabId = "info" | "shipping" | "policies" | "security";

const TABS: { id: TabId; icon: React.ElementType }[] = [
  { id: "info", icon: Store },
  { id: "shipping", icon: MapPin },
  { id: "policies", icon: FileText },
  { id: "security", icon: ShieldCheck },
];

// Internal values; labels come from shop.profile.categories / countries / processing.
const CATEGORIES = ["homeLiving", "fashion", "electronics", "foodBeverage", "sports", "beauty", "artCrafts"] as const;
const COUNTRIES = ["norway", "sweden", "denmark", "finland", "iceland"] as const;
const PROCESSING_TIMES = ["sameDay", "1-2", "2-3", "3-5"] as const;

function SaveButton({
  onClick,
  saved,
  saving,
}: {
  onClick: () => void;
  saved: boolean;
  saving?: boolean;
}) {
  const t = useTranslations("shop.profile");
  const tCommon = useTranslations("common");
  return (
    <motion.button
      onClick={onClick}
      disabled={saving}
      animate={saved ? { backgroundColor: "#001a41" } : { backgroundColor: "#00f3ff" }}
      transition={{ duration: 0.25, ease: EASE }}
      className="flex items-center gap-2 h-10 px-5 rounded-xl border-2 border-transparent hover:border-deep-navy active:scale-[0.97] transition-all duration-150 text-sm font-bold disabled:opacity-70"
    >
      {saved ? (
        <>
          <Check className="w-4 h-4 text-primary-container" />
          <span className="text-primary-container">{tCommon("saved")}</span>
        </>
      ) : saving ? (
        <>
          <Loader2 className="w-4 h-4 text-deep-navy animate-spin" />
          <span className="text-deep-navy">{tCommon("saving")}</span>
        </>
      ) : (
        <>
          <Save className="w-4 h-4 text-deep-navy" />
          <span className="text-deep-navy">{t("saveChanges")}</span>
        </>
      )}
    </motion.button>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <label className="block text-[10px] font-bold uppercase tracking-[0.12em] text-on-surface-variant mb-2">
      {children}
    </label>
  );
}

function Input({
  value,
  onChange,
  placeholder,
  type = "text",
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="block w-full h-11 px-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
    />
  );
}

export default function ShopProfilePage() {
  const t = useTranslations("shop.profile");
  const [activeTab, setActiveTab] = useState<TabId>("info");
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<{ message?: string } | null>(null);
  const [userId, setUserId] = useState("");

  // Store info state — storeName is the seller's account name (persisted).
  const [storeName, setStoreName] = useState("");
  const [tagline, setTagline] = useState("Scandinavian design for modern living"); // i18n-ignore sample shop content, editable and never saved
  const [description, setDescription] = useState(
    "We curate premium Scandinavian homeware and lifestyle products, bringing the essence of Nordic design to your home. Every piece in our collection is selected for its craftsmanship, sustainability, and timeless aesthetic." // i18n-ignore sample shop content, editable and never saved
  );
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("homeLiving");
  const [website, setWebsite] = useState("");

  // Contact & shipping state — phone + address are persisted to the seller profile.
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [country, setCountry] = useState<(typeof COUNTRIES)[number]>("norway");
  const [processingTime, setProcessingTime] = useState<(typeof PROCESSING_TIMES)[number]>("1-2");
  const [freeShipping, setFreeShipping] = useState("500000");

  // Policies state — display-only (no backend storage).
  const [returnPolicy, setReturnPolicy] = useState(
    "We accept returns within 30 days of delivery. Items must be unused, in their original packaging. Contact us to initiate a return. Refunds are processed within 5-7 business days." // i18n-ignore sample shop content, editable and never saved
  );
  const [privacyNote, setPrivacyNote] = useState(
    "We collect only the information necessary to process your order and improve our services. Your personal data is never sold to third parties." // i18n-ignore sample shop content, editable and never saved
  );

  useEffect(() => {
    const u = getUser();
    if (!u?.userId) { setLoading(false); return; }
    setUserId(u.userId);
    let alive = true;
    (async () => {
      const [p, s] = await Promise.allSettled([
        fetchMyProfile(),
        fetchSellerProfile(u.userId),
      ]);
      if (!alive) return;
      if (p.status === "fulfilled") {
        setStoreName(p.value.name ?? "");
        setEmail(p.value.email ?? "");
      }
      if (s.status === "fulfilled") {
        setPhone(s.value.phone ?? "");
        setAddress(s.value.address ?? "");
      }
      setLoading(false);
    })();
    return () => { alive = false; };
  }, []);

  async function handleSave() {
    if (!userId) return;
    setSaving(true);
    setSaveError(null);
    try {
      await Promise.all([
        updateMyProfile({ name: storeName.trim() }),
        updateSellerProfile(userId, { phone: phone.trim(), address: address.trim() }),
      ]);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err: unknown) {
      setSaveError({ message: (err as { message?: string })?.message });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh] text-on-surface-variant">
        <Loader2 className="w-6 h-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="p-6 lg:p-8 max-w-[900px] mx-auto w-full">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4 mb-8">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <div className="h-px w-5 bg-primary-container" />
            <p className="text-label-caps text-primary">{t("eyebrow")}</p>
          </div>
          <h1 className="text-2xl font-bold text-deep-navy tracking-tight">
            {t("title")}
          </h1>
          <p className="text-sm text-on-surface-variant mt-0.5">
            {t("subtitle")}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <SaveButton onClick={handleSave} saved={saved} saving={saving} />
          {saveError && <p className="text-xs font-medium text-error">{saveError.message || t("saveFailed")}</p>}
        </div>
      </div>

      {/* Store banner strip */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: EASE }}
        className="bg-white border-2 border-deep-navy rounded-xl overflow-hidden mb-6"
      >
        {/* Banner */}
        <div className="h-28 bg-gradient-to-r from-deep-navy via-deep-navy/80 to-primary/30 relative">
          <button className="absolute inset-0 flex items-center justify-center gap-2 text-white/60 hover:text-white transition-colors text-sm font-medium">
            <Camera className="w-4 h-4" />
            {t("changeBanner")}
          </button>
        </div>

        {/* Avatar + info */}
        <div className="px-6 pb-5">
          <div className="flex items-end gap-4 -mt-7 mb-4">
            <div className="relative shrink-0">
              <div className="w-16 h-16 bg-primary-container border-4 border-white rounded-xl flex items-center justify-center text-xl font-bold text-deep-navy shadow-sm uppercase">
                {storeName ? storeName.trim().slice(0, 2) : "··"}
              </div>
              <button className="absolute -bottom-1 -right-1 w-5 h-5 bg-deep-navy rounded-full flex items-center justify-center border-2 border-white">
                <Camera className="w-2.5 h-2.5 text-primary-container" />
              </button>
            </div>
            <div className="pb-1">
              <p className="font-bold text-deep-navy capitalize">{storeName || t("yourShop")}</p>
              <div className="flex items-center gap-2 mt-0.5">
                <div className="flex items-center gap-1">
                  <Star className="w-3 h-3 text-primary fill-primary" />
                  <span className="text-xs font-medium text-on-surface-variant">
                    {t("rating", { rating: "4.9", count: 128 })}
                  </span>
                </div>
                <span className="text-outline-variant">·</span>
                <div className="flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-primary" />
                  <span className="text-xs text-primary font-semibold">
                    {t("verified")}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </motion.div>

      {/* Tab bar */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: EASE, delay: 0.06 }}
        className="flex border-2 border-deep-navy rounded-xl overflow-hidden bg-white mb-5"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 flex items-center justify-center gap-2 py-3 text-sm font-semibold transition-all duration-150 ${
                active
                  ? "bg-deep-navy text-white"
                  : "text-on-surface-variant hover:text-deep-navy hover:bg-surface-container-low"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="hidden sm:inline">{t(`tabs.${tab.id}`)}</span>
            </button>
          );
        })}
      </motion.div>

      {/* Tab content */}
      <motion.div
        key={activeTab}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: EASE }}
        className="bg-white border-2 border-deep-navy rounded-xl p-6"
      >
        {activeTab === "info" && (
          <div className="space-y-6">
            <div>
              <FieldLabel>{t("fields.storeName")}</FieldLabel>
              <Input value={storeName} onChange={setStoreName} placeholder={t("fields.storeNamePlaceholder")} />
            </div>

            <div>
              <FieldLabel>{t("fields.tagline")}</FieldLabel>
              <Input
                value={tagline}
                onChange={setTagline}
                placeholder={t("fields.taglinePlaceholder")}
              />
              <p className="text-[10px] text-on-surface-variant mt-1.5">
                {t("fields.taglineHint")}
              </p>
            </div>

            <div>
              <FieldLabel>{t("fields.description")}</FieldLabel>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={4}
                placeholder={t("fields.descriptionPlaceholder")}
                className="block w-full px-4 py-3 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150 resize-none leading-relaxed"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-5">
              <div>
                <FieldLabel>{t("fields.category")}</FieldLabel>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as (typeof CATEGORIES)[number])}
                  className="block w-full h-11 px-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface focus:border-primary-container outline-none transition-colors duration-150 appearance-none"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>{t(`categories.${c}`)}</option>
                  ))}
                </select>
              </div>

              <div>
                <FieldLabel>{t("fields.website")}</FieldLabel>
                <div className="relative">
                  <Globe className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-outline" />
                  <input
                    type="url"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                    placeholder={t("fields.websitePlaceholder")}
                    className="block w-full h-11 pl-10 pr-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === "shipping" && (
          <div className="space-y-6">
            <div className="grid sm:grid-cols-2 gap-5">
              <div>
                <FieldLabel>{t("fields.email")}</FieldLabel>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-outline" />
                  <input
                    type="email"
                    value={email}
                    disabled
                    className="block w-full h-11 pl-10 pr-4 border-2 border-deep-navy/10 rounded-xl bg-surface-container-low text-sm text-on-surface-variant outline-none cursor-not-allowed"
                  />
                </div>
              </div>

              <div>
                <FieldLabel>{t("fields.phone")}</FieldLabel>
                <div className="relative">
                  <Phone className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-outline" />
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="block w-full h-11 pl-10 pr-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface focus:border-primary-container outline-none transition-colors duration-150"
                  />
                </div>
              </div>
            </div>

            <div>
              <FieldLabel>{t("fields.address")}</FieldLabel>
              <div className="relative">
                <MapPin className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-outline" />
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="block w-full h-11 pl-10 pr-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface focus:border-primary-container outline-none transition-colors duration-150"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-5">
              <div>
                <FieldLabel>{t("fields.city")}</FieldLabel>
                <Input value={city} onChange={setCity} />
              </div>
              <div>
                <FieldLabel>{t("fields.country")}</FieldLabel>
                <select
                  value={country}
                  onChange={(e) => setCountry(e.target.value as (typeof COUNTRIES)[number])}
                  className="block w-full h-11 px-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface focus:border-primary-container outline-none transition-colors duration-150"
                >
                  {COUNTRIES.map((c) => (
                    <option key={c} value={c}>{t(`countries.${c}`)}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="border-t border-outline-variant pt-6">
              <h3 className="font-bold text-deep-navy mb-4 text-sm">
                {t("shippingSettings")}
              </h3>
              <div className="grid sm:grid-cols-2 gap-5">
                <div>
                  <FieldLabel>{t("processingTime")}</FieldLabel>
                  <div className="relative">
                    <Clock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-outline" />
                    <select
                      value={processingTime}
                      onChange={(e) => setProcessingTime(e.target.value as (typeof PROCESSING_TIMES)[number])}
                      className="block w-full h-11 pl-10 pr-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface focus:border-primary-container outline-none transition-colors duration-150"
                    >
                      {PROCESSING_TIMES.map((pt) => (
                        <option key={pt} value={pt}>
                          {pt === "sameDay" ? t("processing.sameDay") : t("processing.range", { range: pt })}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <FieldLabel>{t("freeShipping")}</FieldLabel>
                  <input
                    type="number"
                    value={freeShipping}
                    onChange={(e) => setFreeShipping(e.target.value)}
                    min={0}
                    className="block w-full h-11 px-4 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface focus:border-primary-container outline-none transition-colors duration-150"
                  />
                  <p className="text-[10px] text-on-surface-variant mt-1.5">
                    {t("freeShippingHint")}
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === "policies" && (
          <div className="space-y-6">
            <div>
              <FieldLabel>{t("policies.returnPolicy")}</FieldLabel>
              <textarea
                value={returnPolicy}
                onChange={(e) => setReturnPolicy(e.target.value)}
                rows={6}
                className="block w-full px-4 py-3 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150 resize-none leading-relaxed"
              />
              <p className="text-[10px] text-on-surface-variant mt-1.5">
                {t("policies.returnHint")}
              </p>
            </div>

            <div>
              <FieldLabel>{t("policies.privacy")}</FieldLabel>
              <textarea
                value={privacyNote}
                onChange={(e) => setPrivacyNote(e.target.value)}
                rows={4}
                className="block w-full px-4 py-3 border-2 border-deep-navy/20 rounded-xl bg-white text-sm text-on-surface placeholder:text-outline focus:border-primary-container outline-none transition-colors duration-150 resize-none leading-relaxed"
              />
            </div>

            <div className="p-4 bg-surface-container-low border border-outline-variant rounded-xl text-xs text-on-surface-variant leading-relaxed">
              <p className="font-bold text-deep-navy mb-1">{t("policies.noteTitle")}</p>
              {t.rich("policies.agreement", {
                link: (chunks) => (
                  <span className="underline cursor-pointer text-primary">{chunks}</span>
                ),
              })}
            </div>
          </div>
        )}

        {activeTab === "security" && (
          <div className="max-w-xl">
            <TwoFactorToggle />
          </div>
        )}
      </motion.div>

      {activeTab !== "security" && (
        <div className="mt-4 flex justify-end">
          <SaveButton onClick={handleSave} saved={saved} />
        </div>
      )}
    </div>
  );
}
