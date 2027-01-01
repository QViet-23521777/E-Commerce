"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import ProductLineItem from "@/components/ProductLineItem";
import { useParams, useRouter } from "next/navigation";
import { motion } from "motion/react";
import {
  Truck,
  CheckCircle2,
  Clock,
  ChevronLeft,
  MapPin,
  Package,
  Star,
  XCircle,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormat } from "@/lib/useFormat";
import { translateOr } from "@/lib/i18nKeys";
import {
  fetchOrderById,
  cancelOrder,
  isCancellable,
  type Order,
} from "@/lib/orders";
import { getOrderSnapshot, fetchOrderSnapshot, type OrderSnapshot } from "@/lib/cart";
import { fetchSellerPublicProfile, type PublicShop } from "@/lib/seller";
import { isLoggedIn } from "@/lib/auth";
import {
  fetchTracking,
  type TrackingView,
  type TrackingPush,
  type TrackingGps,
} from "@/lib/tracking";
import { useSocketEvent, useSocketConnected } from "@/lib/socket";
import OrderChat from "@/components/OrderChat";
import OrderTimeline from "@/components/OrderTimeline";
import DeliveryNow from "@/components/DeliveryNow";
import Redelivery from "@/components/Redelivery";
import { useDispatchRefresh } from "@/components/dispatch/useDispatchRefresh";
import { shortOrderId } from "@/lib/orderCode";

const RANK: Record<Order["fulfillmentStatus"], number> = {
  to_confirm: 0,
  processing: 1,
  shipped: 2,
  delivered: 3,
  cancelled: 3,
};

function fromShipment(s: TrackingView["status"]): Order["fulfillmentStatus"] | null {
  switch (s) {
    case "picked_up":
    case "in_transit":
    case "at_hub":
    case "in_customs":
    case "out_for_delivery":
      return "shipped";
    case "delivered":
      return "delivered";
    default:
      // "cancelled" is deliberately ignored: only payment decides that an
      // order is cancelled (a rolled-back cancel leaves the shipment cancelled
      // while the order is not, and the buyer must still be able to retry).
      return null;
  }
}

/** The order's own status, advanced by the shipment when that is further along. */
function effectiveStatus(
  order: Order["fulfillmentStatus"],
  tracking: TrackingView | null,
): Order["fulfillmentStatus"] {
  const ship = tracking ? fromShipment(tracking.status) : null;
  if (!ship) return order;
  if (order === "cancelled") return "cancelled";
  return RANK[ship] > RANK[order] ? ship : order;
}

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];
const PLACEHOLDER_IMG = "https://placehold.co/80x80/e2e2e2/6a7a7b?text=IMG"; // i18n-ignore image URL

type Step = {
  label: string;
  date: string;
  done: boolean;
  active?: boolean;
  icon: typeof CheckCircle2;
};

type OrdersT = ReturnType<typeof useTranslations<"orders">>;

function buildSteps(order: Order, t: OrdersT, fmt: (iso?: string | null) => string): Step[] {
  const fs = order.fulfillmentStatus;
  const reached = (s: Order["fulfillmentStatus"][]) => s.includes(fs);
  const paid = order.status === "paid";
  return [
    {
      label: t("steps.placed"),
      date: fmt(order.createdAt),
      done: true,
      icon: CheckCircle2,
    },
    {
      label: t("steps.paymentConfirmed"),
      date: paid ? fmt(order.paidAt) || t("stepDate.paid") : t("stepDate.pending"),
      done: paid,
      icon: CheckCircle2,
    },
    {
      label: t("steps.processing"),
      date: reached(["processing", "shipped", "delivered"]) ? t("stepDate.confirmed") : "",
      done: reached(["processing", "shipped", "delivered"]),
      active: fs === "processing",
      icon: Clock,
    },
    {
      label: t("steps.shipped"),
      date: order.trackingNo ? t("stepDate.tracking", { no: order.trackingNo }) : "",
      done: reached(["shipped", "delivered"]),
      active: fs === "shipped",
      icon: Truck,
    },
    {
      label: t("steps.delivered"),
      date: fs === "delivered" ? t("stepDate.completed") : "",
      done: fs === "delivered",
      active: fs === "delivered",
      icon: MapPin,
    },
  ];
}

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const orderId = params?.id ?? "";
  const router = useRouter();
  const t = useTranslations("orders");
  const tc = useTranslations("common");
  const { price, dateTime } = useFormat();
  const fmt = (iso?: string | null): string => {
    if (!iso || Number.isNaN(new Date(iso).getTime())) return "";
    return dateTime(iso);
  };

  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [shop, setShop] = useState<PublicShop | null>(null);
  const [cancelling, setCancelling] = useState(false);
  // Raw backend message (shown as received); empty means use our own text.
  const [actionError, setActionError] = useState<string | null>(null);

  // Snapshot gives instant line items while the live order loads. Local-first,
  // with a server fallback so the basket is recoverable on another device.
  const [snapshot, setSnapshot] = useState<OrderSnapshot | null>(
    orderId ? getOrderSnapshot(orderId) : null,
  );
  // Ask the server only once the live order has loaded without line items (an
  // order with neither items nor a snapshot still costs one 404).
  const needsSnapshot = !!order && !(order.items && order.items.length > 0);
  useEffect(() => {
    if (!orderId || snapshot || !needsSnapshot) return;
    let active = true;
    fetchOrderSnapshot(orderId).then((s) => { if (active && s) setSnapshot(s); });
    return () => { active = false; };
  }, [orderId, snapshot, needsSnapshot]);

  useEffect(() => {
    if (!isLoggedIn()) {
      router.replace(`/login?from=/orders/${orderId}`);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchOrderById(orderId)
      .then(async (o) => {
        if (cancelled) return;
        if (!o) {
          setNotFound(true);
          return;
        }
        setOrder(o);
        const sellerId = o.items?.find((i) => i.sellerId)?.sellerId;
        if (sellerId) {
          const sp = await fetchSellerPublicProfile(sellerId);
          if (!cancelled) setShop(sp);
        }
      })
      .catch(() => {
        if (!cancelled) setNotFound(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orderId, router]);

  const [tracking, setTracking] = useState<TrackingView | null>(null);
  const [focusSeq, setFocusSeq] = useState<number | null>(null);
  const followUp = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Only the latest request may apply its result; a failed refetch keeps the
  // timeline already on screen (only a 404 clears it).
  const trackingReq = useRef(0);
  const refetchTracking = useCallback(() => {
    if (!orderId) return;
    const req = ++trackingReq.current;
    fetchTracking(orderId)
      .then((t) => {
        if (req === trackingReq.current) setTracking(t);
      })
      .catch(() => {});
  }, [orderId]);

  useEffect(() => {
    if (!orderId || !isLoggedIn()) return;
    refetchTracking();
    return () => {
      // Invalidate in-flight requests; a counter, not a DOM ref.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      trackingReq.current++;
    };
  }, [orderId, refetchTracking]);

  // Clear a pending follow-up refetch on unmount.
  useEffect(
    () => () => {
      if (followUp.current) clearTimeout(followUp.current);
    },
    [],
  );

  useSocketEvent<TrackingPush>("tracking:event", (p) => {
    if (p.orderId !== orderId) return;
    refetchTracking();
    // Payment applies the same event in parallel; re-read the order once it has.
    if (followUp.current) clearTimeout(followUp.current);
    followUp.current = setTimeout(() => {
      followUp.current = null;
      fetchOrderById(orderId).then((o) => {
        if (o) setOrder(o);
      });
    }, 2000);
  });
  useSocketConnected(refetchTracking);

  // The shipper turned to this order or to another one.
  useDispatchRefresh(refetchTracking, false, 300);

  // Live shipper position: moves the dot locally, no refetch.
  useSocketEvent<TrackingGps>("tracking:gps", (p) => {
    if (p.orderId !== orderId) return;
    // Not known to be coming here: the server says whether this point still counts.
    if (tracking?.heading === false) return void refetchTracking();
    setTracking((t) => (t ? { ...t, lastLocation: { lat: p.lat, lng: p.lng, at: p.at } } : t));
  });

  const handleCancel = async () => {
    if (!order) return;
    setActionError(null);
    setCancelling(true);
    try {
      const updated = await cancelOrder(order.orderId);
      setOrder(updated);
    } catch (e) {
      setActionError((e as { message?: string })?.message || "");
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <main className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-on-surface-variant" />
        </main>
      </div>
    );
  }

  if (notFound || !order) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <main className="flex-1 flex items-center justify-center px-4">
          <div className="text-center max-w-sm">
            <Package className="w-12 h-12 text-outline mx-auto mb-4" />
            <h1 className="text-headline-md text-deep-navy mb-2">
              {t("notFoundTitle")}
            </h1>
            <p className="text-sm text-on-surface-variant mb-8">
              {t("notFoundBody")}
            </p>
            <Link
              href="/orders"
              className="inline-flex items-center gap-2 bg-primary-container text-deep-navy text-label-caps font-bold px-8 py-3.5 rounded-xl border-2 border-transparent hover:border-deep-navy transition-colors"
            >
              {t("backToOrders")}
            </Link>
          </div>
        </main>
      </div>
    );
  }

  const items =
    order.items && order.items.length > 0 ? order.items : snapshot?.items ?? [];
  const status = effectiveStatus(order.fulfillmentStatus, tracking);
  const isCancelled = status === "cancelled";
  const steps = buildSteps({ ...order, fulfillmentStatus: status }, t, fmt);
  const progressPct = Math.round(
    (steps.filter((s) => s.done).length / steps.length) * 100,
  );
  const addr = order.shippingAddress;

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-10 py-12">
        {/* Breadcrumb */}
        <Link
          href="/orders"
          className="inline-flex items-center gap-1.5 text-sm text-on-surface-variant hover:text-on-surface mb-6 transition-colors duration-150"
        >
          <ChevronLeft className="w-4 h-4" />
          {t("backToOrders")}
        </Link>

        <div className="flex items-start justify-between flex-wrap gap-4 mb-8">
          <div>
            <p className="text-label-caps text-primary mb-1">
              {t("orderNo", { id: shortOrderId(order.orderId) })}
            </p>
            <h1 className="text-display-lg-mobile text-on-surface">
              {t("detailTitle")}
            </h1>
            <p className="text-on-surface-variant mt-1">
              {t("placedOn", { date: fmt(order.createdAt) })}
            </p>
          </div>
          <div className="flex gap-2 flex-wrap">
            {isCancellable({ fulfillmentStatus: status }) && (
              <button
                onClick={handleCancel}
                disabled={cancelling}
                className="flex items-center gap-2 border-2 border-error text-error px-4 py-2.5 rounded-lg text-button hover:bg-error/5 transition-all duration-150 disabled:opacity-50"
              >
                {cancelling ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <XCircle className="w-4 h-4" />
                )}
                {t("cancelOrder")}
              </button>
            )}
            {status === "delivered" && (
              <Link
                href={`/orders/${order.orderId}/review`}
                className="flex items-center gap-2 bg-primary-container text-deep-navy px-4 py-2.5 rounded-lg text-button border-2 border-transparent hover:border-deep-navy transition-all duration-150 active:scale-[0.97]"
              >
                <Star className="w-4 h-4" />
                {t("writeReview")}
              </Link>
            )}
          </div>
        </div>

        {actionError !== null && (
          <div className="mb-6 flex items-center gap-2 text-sm text-error border-2 border-error/30 bg-error/5 rounded-xl px-4 py-3">
            <AlertCircle className="w-4 h-4 shrink-0" /> {actionError || t("cancelFailed")}
          </div>
        )}

        <div className="grid lg:grid-cols-3 gap-6">
          {/* Left: Tracking + Items */}
          <div className="lg:col-span-2 space-y-6">
            {/* Tracking / Status Card */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{
                opacity: 1,
                y: 0,
                transition: { duration: 0.4, ease: EASE },
              }}
              className="border-2 border-deep-navy rounded-xl p-6 bg-surface-container-lowest"
            >
              {isCancelled ? (
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-error rounded-lg flex items-center justify-center shrink-0">
                    <XCircle className="w-5 h-5 text-white" />
                  </div>
                  <div className="flex-1">
                    <p className="font-semibold text-on-surface">
                      {t("cancelledTitle")}
                    </p>
                    <p className="text-xs text-on-surface-variant">
                      {order.refundedAt
                        ? t("refundedOn", { date: fmt(order.refundedAt) })
                        : t("wasCancelled")}
                    </p>
                  </div>
                  <span className="text-label-caps border border-error/30 text-error bg-error/5 px-2 py-0.5 rounded-full">
                    {t("status.cancelled")}
                  </span>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-3 mb-5">
                    <div className="w-10 h-10 bg-deep-navy rounded-lg flex items-center justify-center shrink-0">
                      <Truck className="w-5 h-5 text-primary-container" />
                    </div>
                    <div className="flex-1">
                      <p className="font-semibold text-on-surface">
                        {translateOr(t, `status.${status}`, status)}
                      </p>
                      <p className="text-xs text-on-surface-variant">
                        {order.status === "paid"
                          ? t("paymentConfirmed")
                          : t("awaitingPayment")}
                      </p>
                    </div>
                    <span className="text-label-caps border border-tertiary/30 text-tertiary bg-tertiary/5 px-2 py-0.5 rounded-full">
                      {translateOr(t, `status.${status}`, status)}
                    </span>
                  </div>

                  {/* Progress bar */}
                  <div className="relative h-1.5 bg-surface-container-high rounded-full overflow-hidden mb-8">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{
                        width: `${progressPct}%`,
                        transition: { duration: 0.8, ease: EASE, delay: 0.3 },
                      }}
                      className="absolute inset-y-0 left-0 bg-primary-container rounded-full"
                    />
                  </div>

                  {/* Steps */}
                  <div className="relative">
                    {steps.map((step, i) => {
                      const Icon = step.icon;
                      const isLast = i === steps.length - 1;
                      const isActive = !!step.active && !step.done;
                      const isFuture = !step.done && !isActive;
                      return (
                        <div key={step.label} className="flex gap-4">
                          <div className="flex flex-col items-center">
                            <div
                              className={`w-8 h-8 rounded-full flex items-center justify-center border-2 shrink-0 ${
                                step.done
                                  ? "bg-deep-navy border-deep-navy"
                                  : isActive
                                    ? "bg-primary-container border-primary-container"
                                    : "bg-surface-container border-outline-variant"
                              }`}
                            >
                              <Icon
                                className={`w-3.5 h-3.5 ${
                                  step.done
                                    ? "text-primary-container"
                                    : isActive
                                      ? "text-deep-navy"
                                      : "text-outline"
                                }`}
                              />
                            </div>
                            {!isLast && (
                              <div
                                className={`w-0.5 my-1 ${
                                  step.done ? "bg-deep-navy" : "bg-outline-variant"
                                }`}
                                style={{ minHeight: "2rem" }}
                              />
                            )}
                          </div>
                          <div className={`pb-4 ${isLast ? "pb-0" : ""}`}>
                            <p
                              className={`font-semibold text-sm ${
                                isFuture
                                  ? "text-on-surface-variant"
                                  : "text-on-surface"
                              }`}
                            >
                              {step.label}
                              {isActive && (
                                <span className="ml-2 text-label-caps text-primary-container bg-deep-navy px-1.5 py-0.5 rounded">
                                  {t("current")}
                                </span>
                              )}
                            </p>
                            {step.date && (
                              <p
                                className={`text-xs mt-0.5 ${
                                  isFuture
                                    ? "text-outline"
                                    : "text-on-surface-variant"
                                }`}
                              >
                                {step.date}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </motion.div>

            {tracking && (
              <Redelivery
                view={tracking}
                onChosen={(v) => {
                  trackingReq.current++; // an older answer still on its way must not undo this
                  setTracking(v);
                }}
                onStale={refetchTracking}
              />
            )}

            <OrderTimeline
              tracking={tracking}
              map={tracking ? <DeliveryNow view={tracking} focusSeq={focusSeq} /> : null}
              onSelectLeg={setFocusSeq}
              selectedSeq={focusSeq}
            />

            {tracking && (
              <OrderChat
                orderId={tracking.orderId}
                status={tracking.status}
                goods={items.map((i) => ({ name: i.name, image: i.image, quantity: "quantity" in i ? i.quantity : i.qty }))}
              />
            )}

            {/* Items */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{
                opacity: 1,
                y: 0,
                transition: { duration: 0.4, ease: EASE, delay: 0.1 },
              }}
              className="border-2 border-deep-navy rounded-xl p-6 bg-surface-container-lowest"
            >
              <h2 className="font-semibold text-on-surface mb-4">
                {t("itemsOrdered")}
              </h2>
              <div className="space-y-4">
                {items.map((item, idx) => {
                  const img =
                    "image" in item
                      ? item.image || PLACEHOLDER_IMG
                      : PLACEHOLDER_IMG;
                  const qty = "quantity" in item ? item.quantity : item.qty;
                  const line =
                    "totalPrice" in item
                      ? item.totalPrice
                      : item.price * item.qty;
                  // Payment lines: productId is the inventory id, the catalog
                  // id is catalogProductId. Snapshot lines: productId is the
                  // catalog id.
                  const catalogId =
                    "catalogProductId" in item
                      ? item.catalogProductId
                      : item.productId;
                  return (
                    <ProductLineItem
                      key={`${item.name}-${idx}`}
                      productId={catalogId}
                      name={item.name}
                      image={img}
                      thumbClassName="w-20 h-20 rounded-lg border border-outline-variant"
                      nameClassName="block font-semibold text-on-surface"
                      infoClassName="flex-1"
                      details={
                        <p className="text-sm text-on-surface-variant mt-1">
                          {tc("qty", { qty })}
                        </p>
                      }
                      aside={
                        <p className="font-bold text-on-surface">
                          {price(line)}
                        </p>
                      }
                    />
                  );
                })}
              </div>
            </motion.div>
          </div>

          {/* Right: Summary Cards */}
          <div className="space-y-4">
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{
                opacity: 1,
                y: 0,
                transition: { duration: 0.4, ease: EASE, delay: 0.15 },
              }}
              className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest"
            >
              <h3 className="font-semibold text-on-surface mb-4">
                {t("summary")}
              </h3>
              <div className="space-y-2 text-sm">
                <div className="flex justify-between text-on-surface-variant">
                  <span>{t("payment")}</span>
                  <span>
                    {order.partnerCode === "WALLET" ? tc("wallet") : tc("momo")}
                  </span>
                </div>
                <div className="flex justify-between text-on-surface-variant">
                  <span>{t("paymentState")}</span>
                  <span className="capitalize">{translateOr(t, `paymentStatus.${order.status}`, order.status)}</span>
                </div>
                <div className="border-t border-outline-variant pt-2 flex justify-between font-bold text-on-surface">
                  <span>{tc("total")}</span>
                  <span>{price(order.amount)}</span>
                </div>
              </div>
            </motion.div>

            {addr && (addr.fullName || addr.line1) && (
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { duration: 0.4, ease: EASE, delay: 0.2 },
                }}
                className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest"
              >
                <h3 className="font-semibold text-on-surface mb-3">
                  {t("deliveryAddress")}
                </h3>
                <div className="text-sm text-on-surface-variant space-y-0.5">
                  {addr.fullName && (
                    <p className="font-medium text-on-surface">
                      {addr.fullName}
                    </p>
                  )}
                  {addr.line1 && <p>{addr.line1}</p>}
                  {(addr.city || addr.zip) && (
                    <p>
                      {[addr.city, addr.zip].filter(Boolean).join(", ")}
                    </p>
                  )}
                  {addr.phone && <p>{addr.phone}</p>}
                </div>
              </motion.div>
            )}

            {order.trackingNo && (
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { duration: 0.4, ease: EASE, delay: 0.25 },
                }}
                className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest"
              >
                <h3 className="font-semibold text-on-surface mb-3">
                  {t("trackingNumber")}
                </h3>
                <p className="text-sm font-mono text-primary bg-primary/5 px-3 py-2 rounded border border-primary/20 break-all">
                  {order.trackingNo}
                </p>
              </motion.div>
            )}

            {shop && (
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{
                  opacity: 1,
                  y: 0,
                  transition: { duration: 0.4, ease: EASE, delay: 0.3 },
                }}
                className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest"
              >
                <h3 className="font-semibold text-on-surface mb-3">{t("soldBy")}</h3>
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 bg-deep-navy rounded-lg flex items-center justify-center text-xs font-bold text-primary-container shrink-0 uppercase">
                    {shop.name.slice(0, 2)}
                  </div>
                  <div>
                    <p className="font-medium text-sm text-on-surface">
                      {shop.name}
                    </p>
                    {shop.address && (
                      <p className="text-xs text-on-surface-variant">
                        {shop.address}
                      </p>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
