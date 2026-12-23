"use client";

import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";

/** A titled dialog; Escape, the backdrop and the cross close it. */
export default function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("common");
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);
  return (
    <div
      className="fixed inset-0 z-[1500] bg-black/40 flex items-center justify-center px-4 py-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={box}
        tabIndex={-1}
        role="dialog"
        aria-modal="true" // i18n-ignore ARIA token
        aria-labelledby={titleId}
        className="w-full max-w-lg max-h-full flex flex-col bg-white rounded-xl border-2 border-deep-navy outline-none"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-outline-variant">
          <h3 id={titleId} className="font-semibold text-on-surface">
            {title}
          </h3>
          <button onClick={onClose} aria-label={t("close")} className="p-1 text-on-surface-variant hover:text-deep-navy">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
