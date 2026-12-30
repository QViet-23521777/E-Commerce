"use client";

import { useCallback, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { AnimatePresence } from "motion/react";
import { MessageCircle } from "lucide-react";
import { ChatAvatar, ChatWindow } from "@/components/dispatch/ChatWindow";
import MessageBox from "@/components/dispatch/MessageBox";
import OrderStrip from "@/components/dispatch/OrderStrip";
import { useChatChanged } from "@/components/dispatch/useChatChanged";
import { fetchOrderChat, readOrderChat, sendOrderChat, type Goods, type OrderChat as Chat } from "@/lib/staffChat";

/** The buyer's chat with whoever is bringing the order. Hidden until someone is. */
export default function OrderChat({ orderId, status, goods }: { orderId: string; status: string | undefined; goods: Goods[] }) {
  const t = useTranslations("dispatch.chat");
  const [chat, setChat] = useState<Chat | null>(null);
  const [open, setOpen] = useState(false);
  const asked = useRef(0);
  const onScreen = useRef(false);

  const show = useCallback(
    async (get: () => Promise<Chat>) => {
      const mine = ++asked.current;
      const c = await get();
      if (mine !== asked.current) return;
      setChat(c);
      const last = c.messages.at(-1);
      if (c.unread > 0 && last && onScreen.current && document.visibilityState === "visible") await readOrderChat(orderId, last.id);
    },
    [orderId],
  );
  const load = useCallback(() => {
    // Each step of the delivery can bring a driver, or end the conversation.
    void status;
    show(() => fetchOrderChat(orderId)).catch(() => {
      // No shipment yet, or offline: show nothing new.
    });
  }, [orderId, status, show]);
  useChatChanged(load);
  const turn = (on: boolean) => {
    onScreen.current = on;
    setOpen(on);
    if (on) load(); // reads what was waiting
  };

  if (!chat || (!chat.canSend && chat.messages.length === 0)) return null;
  const title = chat.driverCode ? t("withDriver", { code: chat.driverCode }) : t("withDriverPast");
  const last = chat.messages.at(-1);
  return (
    <section className="border-2 border-deep-navy rounded-xl p-5 bg-surface-container-lowest flex flex-wrap items-center gap-3">
      <ChatAvatar who="driver" />
      <div className="min-w-0 flex-1 basis-40">
        <h2 className="font-semibold text-on-surface">{title}</h2>
        {last && <p className="truncate text-sm text-on-surface-variant">{last.mine ? t("you", { text: last.text }) : last.text}</p>}
      </div>
      <button
        onClick={() => turn(true)}
        aria-expanded={open}
        className="relative inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-deep-navy text-primary-container text-sm font-bold active:scale-[0.97] transition-transform"
      >
        <MessageCircle aria-hidden className="w-4 h-4" /> {t("chatDriver")}
        {chat.unread > 0 && !open && (
          <span className="absolute -top-2 -right-2 min-w-5 h-5 px-1 rounded-full bg-error text-white text-[11px] font-bold flex items-center justify-center">
            <span aria-hidden>{chat.unread}</span>
            <span className="sr-only">{t("unread", { count: chat.unread })}</span>
          </span>
        )}
      </button>
      {/* Above the shop chat button, which stays in the same corner. */}
      <div className="fixed bottom-6 right-4 sm:right-6 z-[110]">
        <AnimatePresence>
          {open && (
            <ChatWindow who="driver" title={title} onClose={() => turn(false)}>
              <OrderStrip orderId={orderId} goods={goods} />
              <MessageBox
                messages={chat.messages}
                canSend={chat.canSend}
                closedText={t("closedBuyer")}
                onSend={(text) => show(() => sendOrderChat(orderId, text))}
              />
            </ChatWindow>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
