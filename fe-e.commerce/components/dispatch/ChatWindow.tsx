"use client";

import { useTranslations } from "next-intl";
import { motion } from "motion/react";
import { ArrowLeft, Truck, User, Warehouse, X } from "lucide-react";
import type { ChatThread } from "@/lib/staffChat";

// The look of the buyers' and shops' chat popup, for the delivery side.

const EASE: [number, number, number, number] = [0.23, 1, 0.32, 1];
const ICON = { hub: Warehouse, driver: Truck, buyer: User };

/** Shows at a glance whether this is a hub, a driver or a buyer. */
export function ChatAvatar({ who, light = false }: { who: ChatThread["with"]; light?: boolean }) {
  const Icon = ICON[who];
  return (
    <span
      aria-hidden
      className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center ${light ? "bg-primary-container text-deep-navy" : "bg-deep-navy text-primary-container"}`}
    >
      <Icon className="w-4 h-4" />
    </span>
  );
}

export function ChatWindow({
  who,
  title,
  note,
  label,
  onBack,
  onClose,
  children,
}: {
  who?: ChatThread["with"];
  title: string;
  /** Said small under the title. */
  note?: string | null;
  label?: React.ReactNode;
  onBack?: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const t = useTranslations("dispatch.chat");
  return (
    <motion.div
      role="dialog"
      aria-label={title}
      initial={{ opacity: 0, y: 20, scale: 0.93 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.3, ease: EASE } }}
      exit={{ opacity: 0, y: 16, scale: 0.93, transition: { duration: 0.2 } }}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      className="absolute bottom-16 right-0 w-[min(380px,calc(100vw-2rem))] h-[min(540px,calc(100dvh-7rem))] bg-white border-2 border-deep-navy rounded-2xl overflow-hidden flex flex-col"
      style={{ boxShadow: "0 24px 48px rgba(0,26,65,0.18)" }}
    >
      <div className="flex items-center gap-2.5 px-4 py-3 bg-deep-navy shrink-0">
        {onBack && (
          <button onClick={onBack} aria-label={t("back")} className="p-1 -ml-1 text-white/70 hover:text-white">
            <ArrowLeft className="w-4 h-4" />
          </button>
        )}
        {who && <ChatAvatar who={who} light />}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-sm font-bold text-white">
            <span className="truncate">{title}</span> {label}
          </p>
          {note && <p className="truncate text-xs text-white/70">{note}</p>}
        </div>
        <button onClick={onClose} aria-label={t("close")} className="p-1 text-white/70 hover:text-white">
          <X className="w-4 h-4" />
        </button>
      </div>
      {children}
    </motion.div>
  );
}
