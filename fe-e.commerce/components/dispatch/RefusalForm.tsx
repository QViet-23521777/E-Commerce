"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { Area, OfferView, Refusal } from "@/lib/dispatch";

const LATER = [15, 30, 60] as const;
const WAYS = ["N", "E", "S", "W"] as const;
const MAX_TEXT = 200;
type Step = "many" | "later" | "direction" | "other";

const button =
  "min-h-11 px-3 py-2 rounded-xl border-2 border-deep-navy/20 text-sm font-semibold text-deep-navy hover:border-deep-navy focus-visible:border-deep-navy outline-none disabled:opacity-50";

/** Up to six amounts below the size of the load. */
export const amounts = (count: number): number[] =>
  [...new Set([1, 2, 3, 5, 8, 12, 20, Math.ceil(count / 2)])].filter((n) => n < count).sort((a, b) => a - b).slice(-6);

/** Why the driver says no: a tap or two, so that the next load they are offered suits them. */
export default function RefusalForm({
  offer,
  busy,
  onSend,
  onBack,
}: {
  offer: Pick<OfferView, "count" | "areas" | "legKind">;
  busy: boolean;
  /** Without a reason: they would rather not say. */
  onSend: (why?: Refusal) => void;
  onBack: () => void;
}) {
  const t = useTranslations("dispatch.offer.why");
  const [step, setStep] = useState<Step | null>(null);
  const [text, setText] = useState("");
  const ways = WAYS.filter((a: Area) => offer.areas?.[a]);

  const grid = (children: React.ReactNode) => <div className="grid grid-cols-3 gap-2 mt-3">{children}</div>;
  return (
    <div>
      <p className="font-bold text-deep-navy">{t(step ?? "title")}</p>
      {step === null && (
        <div className="grid grid-cols-2 gap-2 mt-3">
          {offer.count > 1 && (
            <button className={button} disabled={busy} onClick={() => setStep("many")}>{t("reason.many")}</button>
          )}
          {/* One shop or one hub cannot be made nearer. */}
          {offer.legKind === "last_mile" && (
            <button className={button} disabled={busy} onClick={() => onSend({ reason: "far" })}>{t("reason.far")}</button>
          )}
          <button className={button} disabled={busy} onClick={() => setStep("later")}>{t("reason.later")}</button>
          {ways.length > 1 && (
            <button className={button} disabled={busy} onClick={() => setStep("direction")}>{t("reason.direction")}</button>
          )}
          <button className={button} disabled={busy} onClick={() => onSend({ reason: "off" })}>{t("reason.off")}</button>
          <button className={button} disabled={busy} onClick={() => setStep("other")}>{t("reason.other")}</button>
        </div>
      )}
      {step === "many" && grid(amounts(offer.count).map((n) => (
        <button key={n} className={button} disabled={busy} onClick={() => onSend({ reason: "many", value: n })}>{t("parcels", { count: n })}</button>
      )))}
      {step === "later" && grid(LATER.map((n) => (
        <button key={n} className={button} disabled={busy} onClick={() => onSend({ reason: "later", value: n })}>{t("minutes", { count: n })}</button>
      )))}
      {step === "direction" && grid(ways.map((a) => (
        <button key={a} className={button} disabled={busy} onClick={() => onSend({ reason: "direction", area: a })}>{t(`area.${a}`)}</button>
      )))}
      {step === "other" && (
        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) onSend({ reason: "other", text: text.trim() });
          }}
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX_TEXT}
            rows={2}
            autoFocus
            aria-label={t("other")}
            className="w-full rounded-xl border-2 border-deep-navy/20 focus:border-deep-navy px-3 py-2 text-sm outline-none"
          />
          <p className="text-xs text-on-surface-variant mt-1">{t("noDetails")}</p>
          <button type="submit" className={`${button} w-full mt-2`} disabled={busy || !text.trim()}>{t("send")}</button>
        </form>
      )}
      <div className="flex justify-between gap-3 mt-4 text-sm font-semibold text-on-surface-variant">
        <button className="min-h-11 hover:text-deep-navy" disabled={busy} onClick={() => (step ? setStep(null) : onBack())}>{t("back")}</button>
        <button className="min-h-11 hover:text-deep-navy" disabled={busy} onClick={() => onSend()}>{t("skip")}</button>
      </div>
    </div>
  );
}
