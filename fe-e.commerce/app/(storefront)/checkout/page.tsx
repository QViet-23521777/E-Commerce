"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import ProductLineItem from "@/components/ProductLineItem";
import { useRouter, useSearchParams } from "next/navigation";
import { motion, AnimatePresence } from "motion/react";
import {
  ChevronRight,
  ChevronLeft,
  Wallet as WalletIcon,
  Truck,
  ShoppingBag,
  CheckCircle2,
  Lock,
  Tag,
  Smartphone,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { fetchShopByProduct } from "@/lib/products";
import { useFormat } from "@/lib/useFormat";
import { FREE_SHIPPING_FROM } from "@/lib/formatCore";
import {
  useCart,
  cartSubtotal,
  getAppliedCoupon,
  setAppliedCoupon,
  clearCart,
  saveOrderSnapshot,
  type CartItem,
} from "@/lib/cart";
import { validatePromotion, redeemPromotion, type PromotionValidation } from "@/lib/promotions";
import { walletCheckout, createMomoPayment } from "@/lib/payments";
import { fetchWallet, type Wallet } from "@/lib/wallet";
import { fetchMyOrders } from "@/lib/orders";
import { lastDelivery, type Delivery } from "@/lib/deliveryAddress";
import { isLoggedIn, getUser } from "@/lib/auth";
import { flushActivities } from "@/lib/activity";
import { PinPicker, type Pin } from "@/components/map";

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];
const SHIPPING_FEE = 25000;

type Step = 0 | 1 | 2 | 3;
type PayMethod = "wallet" | "momo";

const STEPS = [
  { id: "cart", icon: ShoppingBag },
  { id: "delivery", icon: Truck },
  { id: "payment", icon: WalletIcon },
  { id: "confirm", icon: CheckCircle2 },
] as const;

const DELIVERY_FIELDS = [
  { key: "fn", labelKey: "firstName", span: 1 },
  { key: "ln", labelKey: "lastName", span: 1 },
  { key: "phone", labelKey: "phone", span: 2 },
  { key: "line1", labelKey: "street", span: 2 },
  { key: "city", labelKey: "city", span: 1 },
  { key: "zip", labelKey: "zip", span: 1 },
] as const;

export default function CheckoutPage() {
  // useSearchParams needs a Suspense boundary for `next build`.
  return (
    <Suspense fallback={null}>
      <CheckoutContent />
    </Suspense>
  );
}

// Raw code or backend message; translated at render so a language switch updates it.
type OrderError = { code: "insufficientWallet" | "paymentFailed" } | { message: string };

function CheckoutContent() {
  const t = useTranslations("checkout");
  const tCommon = useTranslations("common");
  const { price: formatVND } = useFormat();
  const router = useRouter();
  const voucherParam = useSearchParams().get("voucher");
  const items = useCart();

  const [step, setStep] = useState<Step>(0);
  const [payMethod, setPayMethod] = useState<PayMethod>("wallet");
  const [shipping, setShipping] = useState<"standard" | "express">("standard");
  // The delivery location; required, null until the buyer sets it.
  const [pin, setPin] = useState<Pin | null>(null);

  // Controlled delivery fields (keyed by DELIVERY_FIELDS[].key).
  const [delivery, setDelivery] = useState<Record<string, string>>({
    fn: "",
    ln: "",
    phone: "",
    line1: "",
    city: "",
    zip: "",
  });
  const deliveryComplete = useMemo(
    () =>
      ["fn", "ln", "phone", "line1", "city"].every((k) =>
        (delivery[k] ?? "").trim(),
      ),
    [delivery],
  );

  // The last order's address: undefined while loading, null on a first order.
  const [previous, setPrevious] = useState<Delivery | null | undefined>(undefined);
  const [keepPrevious, setKeepPrevious] = useState(true);
  useEffect(() => {
    let alive = true;
    (isLoggedIn() ? fetchMyOrders() : Promise.resolve([]))
      .then(lastDelivery)
      // Unknown history is treated as a first order: the buyer enters everything.
      .catch(() => null)
      .then((d) => {
        if (alive) setPrevious(d);
      });
    return () => {
      alive = false;
    };
  }, []);

  /** Where the order goes; null until an address and a location are both set. */
  const shipTo = useMemo<Delivery | null>(() => {
    if (previous && keepPrevious) return previous;
    if (previous === undefined || !deliveryComplete || !pin) return null;
    return {
      fullName: `${delivery.fn} ${delivery.ln}`.trim(),
      phone: delivery.phone,
      line1: delivery.line1,
      city: delivery.city,
      zip: delivery.zip,
      lat: pin.lat,
      lng: pin.lng,
    };
  }, [previous, keepPrevious, deliveryComplete, delivery, pin]);

  const [validation, setValidation] = useState<PromotionValidation | null>(null);
  const [wallet, setWallet] = useState<Wallet | null>(null);

  const [placing, setPlacing] = useState(false);
  const [orderError, setOrderError] = useState<OrderError | null>(null);

  const subtotal = useMemo(() => cartSubtotal(items), [items]);
  const promoItems = useMemo(
    () => items.map((i) => ({ productId: i.productId, quantity: i.qty, unitPrice: i.price })),
    [items],
  );

  // Re-validate the carried coupon and load the wallet (auth users only).
  useEffect(() => {
    if (!isLoggedIn()) return;
    fetchWallet().then(setWallet).catch(() => setWallet(null));
  }, []);

  // /checkout?voucher=CODE (livestream "Buy now") applies the live voucher. It
  // replaces any coupon already carried: clicking Buy now is an explicit choice,
  // and a carried coupon is often a stale one from an earlier live. Declared
  // before the validate effect so it picks it up.
  useEffect(() => {
    const code = voucherParam?.trim();
    if (code && getAppliedCoupon() !== code) setAppliedCoupon(code);
  }, [voucherParam]);

  useEffect(() => {
    const code = getAppliedCoupon();
    if (!code || items.length === 0 || !isLoggedIn()) return;
    validatePromotion(code, promoItems)
      .then(setValidation)
      .catch(() => {
        setValidation(null);
        setAppliedCoupon(null);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtotal]);

  const discount = validation?.discountAmount ?? 0;
  const afterDiscount = Math.max(0, subtotal - discount);
  const expressFee = shipping === "express" ? 40000 : 0;
  const baseShipping = afterDiscount >= FREE_SHIPPING_FROM ? 0 : SHIPPING_FEE;
  const shippingFee = baseShipping + expressFee;
  const total = afterDiscount + shippingFee;

  const insufficientWallet =
    payMethod === "wallet" && wallet !== null && wallet.balance < total;

  const placeOrder = useCallback(async () => {
    setOrderError(null);
    if (!isLoggedIn()) {
      router.push("/login?from=/checkout");
      return;
    }
    if (items.length === 0 || !shipTo) return;

    setPlacing(true);
    const couponCode = getAppliedCoupon();
    try {
      // Record the redemption (also re-checks eligibility server-side).
      if (couponCode && validation) {
        try {
          await redeemPromotion(couponCode, promoItems);
        } catch {
          // Non-fatal: proceed with payment even if redemption bookkeeping fails.
        }
      }

      const orderInfo = `MiniSupermarket order · ${items.length} item${items.length > 1 ? "s" : ""}`; // i18n-ignore order payload sent to the API
      const snapshotBase = {
        items: items as CartItem[],
        subtotal,
        discount,
        couponCode: couponCode ?? undefined,
        total,
        createdAt: new Date().toISOString(),
      };

      // Resolve the inventory linkage for EVERY line so the order is always
      // seller-attributed and stock-deducting — never silently amount-only.
      // The catalog `productId` is always present, so re-resolve any line whose
      // `inventoryId` is missing (added before the shop lookup, merged from a
      // guest cart, or where the lookup hadn't finished). A single unlinked
      // line must NOT collapse the whole order to amount-only (the old bug that
      // hid orders from sellers).
      const inventoryIds = await Promise.all(
        items.map(async (i) =>
          i.inventoryId ||
          (await fetchShopByProduct(i.productId).catch(() => null))?.inventoryId,
        ),
      );
      const checkoutItems = items
        .map((i, idx) => ({ inventoryId: inventoryIds[idx], quantity: i.qty }))
        .filter(
          (x): x is { inventoryId: string; quantity: number } => !!x.inventoryId,
        )
        .map((x) => ({ productId: x.inventoryId, quantity: x.quantity }));

      const shippingAddress = shipTo;

      // Always charge the storefront `total` (it carries shipping + discount,
      // which the backend can't recompute). When item lines resolved, send them
      // too so the order is recorded per-seller and stock is deducted; the
      // backend now accepts `items` alongside `amount`.
      const checkoutBase =
        checkoutItems.length > 0
          ? {
              amount: total,
              orderInfo,
              items: checkoutItems,
              shippingAddress,
              shippingMethod: shipping,
            }
          : {
              amount: total,
              orderInfo,
              shippingAddress,
              shippingMethod: shipping,
            };

      if (payMethod === "wallet") {
        const payment = await walletCheckout(checkoutBase);
        saveOrderSnapshot({ orderId: payment.orderId, method: "wallet", ...snapshotBase });
        clearCart();
        setAppliedCoupon(null);
        // Order is confirmed now → the payment service has recorded "buy"
        // activities; flush them so "Customers also bought" can learn from them.
        const u = getUser();
        if (u?.userId) flushActivities(u.userId);
        router.push(`/order-confirmation?orderId=${encodeURIComponent(payment.orderId)}`);
      } else {
        const payment = await createMomoPayment(checkoutBase);
        saveOrderSnapshot({ orderId: payment.orderId, method: "momo", ...snapshotBase });
        clearCart();
        setAppliedCoupon(null);
        const url = `/order-confirmation?orderId=${encodeURIComponent(payment.orderId)}`;
        // Hand off to MoMo's pay page when available; the confirmation page
        // polls the live status either way.
        if (payment.payUrl) {
          router.push(`${url}&payUrl=${encodeURIComponent(payment.payUrl)}`);
        } else {
          router.push(url);
        }
      }
    } catch (err) {
      const e = err as { status?: number; message?: string };
      if (e.status === 402) {
        setOrderError({ code: "insufficientWallet" });
      } else {
        setOrderError(e.message ? { message: e.message } : { code: "paymentFailed" });
      }
      setPlacing(false);
    }
  }, [items, payMethod, total, subtotal, discount, validation, promoItems, router, shipTo, shipping]);

  if (items.length === 0) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <main className="flex-1 flex items-center justify-center px-4">
          <div className="text-center max-w-sm">
            <div className="w-20 h-20 border-2 border-deep-navy rounded-2xl flex items-center justify-center mx-auto mb-6 bg-surface-container">
              <ShoppingBag className="w-9 h-9 text-on-surface-variant" />
            </div>
            <h1 className="text-headline-md text-deep-navy mb-2">{t("emptyTitle")}</h1>
            <p className="text-sm text-on-surface-variant mb-8">
              {t("emptyBody")}
            </p>
            <Link
              href="/search"
              className="inline-flex items-center gap-2 bg-primary-container text-deep-navy text-label-caps font-bold px-8 py-3.5 rounded-xl border-2 border-transparent hover:border-deep-navy transition-colors active:scale-[0.97]"
            >
              {tCommon("browse")}
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-10 py-12">
        {/* Header */}
        <div className="mb-8">
          <p className="text-label-caps text-primary mb-1">{t("eyebrow")}</p>
          <h1 className="text-display-lg-mobile text-on-surface">{t("title")}</h1>
        </div>

        {/* Step Progress */}
        <div className="flex items-center mb-10 gap-0">
          {STEPS.map((s, i) => {
            const done = i < step;
            const active = i === step;
            const Icon = s.icon;
            return (
              <div key={s.id} className="flex items-center flex-1">
                <div className="flex items-center gap-2 shrink-0">
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-all duration-300 ${
                      done
                        ? "bg-deep-navy border-deep-navy text-primary-container"
                        : active
                        ? "border-deep-navy text-on-surface"
                        : "border-outline-variant text-outline"
                    }`}
                  >
                    {done ? <Icon className="w-3.5 h-3.5" /> : i + 1}
                  </div>
                  <span
                    className={`text-sm font-medium hidden sm:inline transition-colors duration-300 ${
                      active ? "text-on-surface" : done ? "text-on-surface-variant" : "text-outline"
                    }`}
                  >
                    {t(`steps.${s.id}`)}
                  </span>
                </div>
                {i < STEPS.length - 1 && (
                  <motion.div
                    animate={{ backgroundColor: done ? "#001a41" : "#b9cacb", transition: { duration: 0.4 } }}
                    className="flex-1 h-0.5 mx-2"
                  />
                )}
              </div>
            );
          })}
        </div>

        <div className="grid lg:grid-cols-3 gap-8">
          {/* Step Content */}
          <div className="lg:col-span-2">
            <AnimatePresence mode="wait">
              {/* Step 0: Cart */}
              {step === 0 && (
                <motion.div
                  key="cart"
                  initial={{ opacity: 0, x: -16 }}
                  animate={{ opacity: 1, x: 0, transition: { duration: 0.3, ease: EASE } }}
                  exit={{ opacity: 0, x: 16, transition: { duration: 0.2 } }}
                >
                  <h2 className="font-semibold text-on-surface mb-4 flex items-center gap-2">
                    <ShoppingBag className="w-5 h-5" /> {t("cartTitle", { count: items.length })}
                  </h2>
                  <div className="space-y-3">
                    {items.map((item) => (
                      <ProductLineItem
                        key={item.productId}
                        className="flex gap-4 border-2 border-deep-navy rounded-xl p-4 bg-surface-container-lowest"
                        productId={item.productId}
                        name={item.name}
                        image={item.image}
                        thumbClassName="w-20 h-20 rounded-lg border border-outline-variant"
                        nameClassName="block font-semibold text-on-surface"
                        infoClassName="flex-1"
                        details={
                          <>
                            {item.variant && (
                              <p className="text-sm text-on-surface-variant">{item.variant}</p>
                            )}
                            <p className="text-sm text-on-surface-variant mt-1">{t("qtyColon", { qty: item.qty })}</p>
                          </>
                        }
                        aside={
                          <p className="font-bold text-on-surface">{formatVND(item.price * item.qty)}</p>
                        }
                      />
                    ))}
                  </div>
                  {validation && (
                    <div className="mt-4 flex items-center gap-2 text-sm text-primary border-2 border-primary/20 bg-primary/5 rounded-xl px-4 py-3">
                      <Tag className="w-4 h-4" />
                      {t.rich("couponApplied", {
                        code: validation.promotion.code,
                        amount: formatVND(validation.discountAmount),
                        strong: (chunks) => <strong>{chunks}</strong>,
                      })}
                    </div>
                  )}
                  <Link
                    href="/cart"
                    className="inline-flex items-center gap-1.5 text-sm text-on-surface-variant hover:text-on-surface mt-4 transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" /> {t("editCart")}
                  </Link>
                </motion.div>
              )}

              {/* Step 1: Delivery */}
              {step === 1 && (
                <motion.div
                  key="delivery"
                  initial={{ opacity: 0, x: -16 }}
                  animate={{ opacity: 1, x: 0, transition: { duration: 0.3, ease: EASE } }}
                  exit={{ opacity: 0, x: 16, transition: { duration: 0.2 } }}
                >
                  <h2 className="font-semibold text-on-surface mb-5 flex items-center gap-2">
                    <Truck className="w-5 h-5" /> {t("deliveryTitle")}
                  </h2>
                  {previous === undefined && (
                    <Loader2 className="w-5 h-5 mb-6 animate-spin text-on-surface-variant" />
                  )}
                  {previous && (
                    <div className="mb-6 space-y-3">
                      <p className="text-sm text-on-surface-variant">{t("previousHint")}</p>
                      {[
                        { keep: true, label: t("keepPrevious") },
                        { keep: false, label: t("useNew") },
                      ].map((o) => (
                        <label
                          key={String(o.keep)}
                          className={`flex items-start gap-3 p-4 rounded-xl border-2 cursor-pointer transition-colors ${
                            keepPrevious === o.keep ? "border-deep-navy bg-surface-container" : "border-outline-variant hover:border-deep-navy"
                          }`}
                        >
                          <input
                            type="radio"
                            name="address"
                            checked={keepPrevious === o.keep}
                            onChange={() => setKeepPrevious(o.keep)}
                            className="mt-1"
                          />
                          <span className="min-w-0 text-sm text-on-surface">
                            <span className="block font-semibold">{o.label}</span>
                            {o.keep && (
                              <span className="block mt-1 break-words">
                                {previous.fullName} · {previous.phone}
                                <br />
                                {previous.line1}, {previous.city}
                              </span>
                            )}
                          </span>
                        </label>
                      ))}
                      {keepPrevious && <PinPicker key="previous" value={previous} />}
                    </div>
                  )}
                  {previous !== undefined && !(previous && keepPrevious) && (
                    <>
                      <div className="grid grid-cols-2 gap-4 mb-6">
                        {DELIVERY_FIELDS.map(({ key, labelKey, span }) => (
                          <div key={key} className={span === 2 ? "col-span-2" : ""}>
                            <label className="block text-xs font-semibold uppercase tracking-wider text-on-surface-variant mb-1.5">
                              {t(`fields.${labelKey}`)}
                              {key !== "zip" && <span className="text-error"> *</span>}
                            </label>
                            <input
                              type="text"
                              value={delivery[key] ?? ""}
                              onChange={(e) =>
                                setDelivery((d) => ({ ...d, [key]: e.target.value }))
                              }
                              className="w-full border-2 border-deep-navy rounded-lg px-4 py-2.5 text-sm bg-transparent text-on-surface focus:border-primary-container focus:outline-none transition-colors"
                            />
                          </div>
                        ))}
                      </div>
                      {!deliveryComplete && (
                        <p className="text-xs text-on-surface-variant mb-6 -mt-3">
                          {t("fillRequired")}
                        </p>
                      )}

                      <div className="mb-6">
                        <p className="block text-xs font-semibold uppercase tracking-wider text-on-surface-variant mb-1.5">
                          {t("pinLabel")}
                          <span className="text-error"> *</span>
                        </p>
                        <PinPicker value={pin} onChange={setPin} city={delivery.city} />
                        {!pin && <p className="mt-1 text-xs text-error">{t("pinRequired")}</p>}
                      </div>
                    </>
                  )}

                  <h3 className="font-semibold text-on-surface mb-3">{t("shippingMethod")}</h3>
                  <div className="space-y-2">
                    {[
                      { id: "standard" as const, label: t("standardLabel"), sub: t("standardSub"), price: baseShipping === 0 ? tCommon("free") : formatVND(SHIPPING_FEE) },
                      { id: "express" as const, label: t("expressLabel"), sub: t("expressSub"), price: `+${formatVND(40000)}` },
                    ].map((opt) => (
                      <label
                        key={opt.id}
                        className={`flex items-center gap-3 border-2 rounded-xl px-4 py-3 cursor-pointer transition-all duration-150 ${
                          shipping === opt.id ? "border-deep-navy bg-surface-container" : "border-outline-variant hover:border-deep-navy"
                        }`}
                      >
                        <input
                          type="radio"
                          name="shipping"
                          checked={shipping === opt.id}
                          onChange={() => setShipping(opt.id)}
                          className="accent-deep-navy"
                        />
                        <div className="flex-1">
                          <p className="font-medium text-sm text-on-surface">{opt.label}</p>
                          <p className="text-xs text-on-surface-variant">{opt.sub}</p>
                        </div>
                        <p className="font-semibold text-sm text-on-surface">{opt.price}</p>
                      </label>
                    ))}
                  </div>
                </motion.div>
              )}

              {/* Step 2: Payment */}
              {step === 2 && (
                <motion.div
                  key="payment"
                  initial={{ opacity: 0, x: -16 }}
                  animate={{ opacity: 1, x: 0, transition: { duration: 0.3, ease: EASE } }}
                  exit={{ opacity: 0, x: 16, transition: { duration: 0.2 } }}
                >
                  <h2 className="font-semibold text-on-surface mb-5 flex items-center gap-2">
                    <WalletIcon className="w-5 h-5" /> {t("paymentTitle")}
                  </h2>

                  {/* Payment Tabs: Wallet + MoMo */}
                  <div className="flex border-2 border-deep-navy rounded-xl overflow-hidden mb-5">
                    {(
                      [
                        { id: "wallet", label: tCommon("wallet") },
                        { id: "momo", label: tCommon("momo") },
                      ] as { id: PayMethod; label: string }[]
                    ).map((m) => (
                      <button
                        key={m.id}
                        onClick={() => setPayMethod(m.id)}
                        className={`flex-1 py-2.5 text-sm font-semibold transition-all duration-150 ${
                          payMethod === m.id ? "bg-deep-navy text-primary-container" : "text-on-surface hover:bg-surface-container"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  <AnimatePresence mode="wait">
                    {payMethod === "wallet" ? (
                      <motion.div
                        key="wallet"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0, transition: { duration: 0.25, ease: EASE } }}
                        exit={{ opacity: 0 }}
                        className="border-2 border-deep-navy rounded-xl p-5 bg-deep-navy text-white"
                      >
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-[10px] font-bold uppercase tracking-widest text-primary-container/80">
                              {t("walletBalance")}
                            </p>
                            <p className="text-2xl font-bold mt-1">
                              {wallet ? formatVND(wallet.balance) : "—"}
                            </p>
                          </div>
                          <div className="w-12 h-12 rounded-xl bg-primary-container/15 flex items-center justify-center">
                            <WalletIcon className="w-6 h-6 text-primary-container" />
                          </div>
                        </div>
                        {insufficientWallet ? (
                          <div className="mt-4 flex items-center gap-2 text-sm bg-error/20 text-error-container rounded-lg px-3 py-2">
                            <AlertCircle className="w-4 h-4 shrink-0" />
                            <span>
                              {t.rich("notEnough", {
                                amount: formatVND(total),
                                link: (chunks) => (
                                  <Link href="/profile" className="underline font-semibold">{chunks}</Link>
                                ),
                              })}
                            </span>
                          </div>
                        ) : (
                          <p className="mt-3 text-xs text-primary-container/70">
                            {t("deductedInstantly", { amount: formatVND(total) })}
                          </p>
                        )}
                      </motion.div>
                    ) : (
                      <motion.div
                        key="momo"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0, transition: { duration: 0.25, ease: EASE } }}
                        exit={{ opacity: 0 }}
                        className="flex flex-col items-center justify-center border-2 border-dashed border-outline-variant rounded-xl py-12 gap-3"
                      >
                        <div className="w-14 h-14 rounded-2xl flex items-center justify-center" style={{ backgroundColor: "#a50064" }}>
                          <Smartphone className="w-7 h-7 text-white" />
                        </div>
                        <p className="font-semibold text-on-surface">{t("payWithMomo")}</p>
                        <p className="text-sm text-on-surface-variant text-center max-w-xs">
                          {t("momoNote", { amount: formatVND(total) })}
                        </p>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className="flex items-center gap-2 mt-4 text-xs text-on-surface-variant">
                    <Lock className="w-3 h-3 shrink-0" />
                    <span>{t("secureNote")}</span>
                  </div>
                </motion.div>
              )}

              {/* Step 3: Confirm */}
              {step === 3 && (
                <motion.div
                  key="confirm"
                  initial={{ opacity: 0, x: -16 }}
                  animate={{ opacity: 1, x: 0, transition: { duration: 0.3, ease: EASE } }}
                  exit={{ opacity: 0, x: 16, transition: { duration: 0.2 } }}
                >
                  <h2 className="font-semibold text-on-surface mb-5">{t("reviewTitle")}</h2>
                  <div className="space-y-3">
                    {[
                      { id: "items", label: t("reviewItems"), content: items.map((i) => `${i.name} ×${i.qty}`).join(", ") },
                      ...(shipTo
                        ? [{ id: "address", label: t("reviewAddress"), content: `${shipTo.fullName} · ${shipTo.phone} · ${shipTo.line1}, ${shipTo.city}` }]
                        : []),
                      {
                        id: "shipping",
                        label: t("reviewShipping"),
                        content:
                          shipping === "standard"
                            ? t("standardSummary", { price: baseShipping === 0 ? tCommon("free") : formatVND(SHIPPING_FEE) })
                            : t("expressSummary", { price: formatVND(SHIPPING_FEE + 40000) }),
                      },
                      { id: "payment", label: t("reviewPayment"), content: payMethod === "wallet" ? t("payWallet") : t("payMomo") },
                      ...(validation ? [{ id: "coupon", label: t("reviewCoupon"), content: `${validation.promotion.code} (−${formatVND(discount)})` }] : []),
                      { id: "total", label: t("orderTotal"), content: formatVND(total) },
                    ].map(({ id, label, content }) => (
                      <div key={id} className="border-2 border-deep-navy rounded-xl p-4 bg-surface-container-lowest">
                        <p className="text-label-caps text-on-surface-variant mb-1">{label}</p>
                        <p className="text-sm text-on-surface font-medium">{content}</p>
                      </div>
                    ))}
                  </div>
                  {orderError && (
                    <div className="mt-4 flex items-center gap-2 text-sm text-error border-2 border-error/30 bg-error/5 rounded-xl px-4 py-3">
                      <AlertCircle className="w-4 h-4 shrink-0" />{" "}
                      {"message" in orderError ? orderError.message : t(orderError.code)}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {/* Navigation */}
            <div className="flex justify-between mt-8">
              {step > 0 ? (
                <button
                  onClick={() => setStep((s) => (s - 1) as Step)}
                  className="flex items-center gap-2 border-2 border-deep-navy text-on-surface px-5 py-2.5 rounded-lg text-button"
                >
                  <ChevronLeft className="w-4 h-4" /> {t("back")}
                </button>
              ) : (
                <Link
                  href="/cart"
                  className="flex items-center gap-2 text-sm text-on-surface-variant hover:text-on-surface transition-colors duration-150"
                >
                  <ChevronLeft className="w-4 h-4" /> {t("backToCart")}
                </Link>
              )}

              {step < 3 ? (
                <button
                  onClick={() => setStep((s) => (s + 1) as Step)}
                  disabled={step === 1 && !shipTo}
                  className="flex items-center gap-2 bg-deep-navy text-primary-container px-6 py-2.5 rounded-lg text-button disabled:opacity-50"
                >
                  {t("continue")} <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  onClick={placeOrder}
                  disabled={placing || !shipTo || (payMethod === "wallet" && insufficientWallet)}
                  className="flex items-center gap-2 bg-primary-container text-deep-navy px-6 py-2.5 rounded-lg text-button font-bold disabled:opacity-50"
                >
                  {placing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> {t("processing")}
                    </>
                  ) : (
                    <>
                      {t("placeOrder")} <CheckCircle2 className="w-4 h-4" />
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Order Summary Sidebar */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE, delay: 0.1 } }}
            className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest h-fit"
          >
            <h3 className="font-semibold text-on-surface mb-4">{t("summaryTitle")}</h3>
            <div className="space-y-3 mb-4">
              {items.map((item) => (
                <ProductLineItem
                  key={item.productId}
                  className="flex gap-3 items-start"
                  productId={item.productId}
                  name={item.name}
                  image={item.image}
                  thumbClassName="w-12 h-12 rounded-lg border border-outline-variant"
                  nameClassName="block text-xs font-semibold text-on-surface truncate"
                  details={<p className="text-xs text-on-surface-variant">{tCommon("qty", { qty: item.qty })}</p>}
                  aside={
                    <p className="text-xs font-bold text-on-surface shrink-0">
                      {formatVND(item.price * item.qty)}
                    </p>
                  }
                />
              ))}
            </div>
            <div className="border-t border-outline-variant pt-3 space-y-2 text-sm">
              <div className="flex justify-between text-on-surface-variant">
                <span>{tCommon("subtotal")}</span>
                <span>{formatVND(subtotal)}</span>
              </div>
              {discount > 0 && (
                <div className="flex justify-between text-primary">
                  <span>{tCommon("discount")} {validation ? `(${validation.promotion.code})` : ""}</span>
                  <span>-{formatVND(discount)}</span>
                </div>
              )}
              <div className="flex justify-between text-on-surface-variant">
                <span>{tCommon("shipping")}</span>
                <span>{shippingFee === 0 ? tCommon("free") : formatVND(shippingFee)}</span>
              </div>
              <div className="flex justify-between font-bold text-on-surface border-t border-outline-variant pt-2">
                <span>{tCommon("total")}</span>
                <span>{formatVND(total)}</span>
              </div>
            </div>
          </motion.div>
        </div>
      </div>
    </div>
  );
}
