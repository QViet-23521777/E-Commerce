"use client";

import { useCallback, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import MessageBox from "@/components/dispatch/MessageBox";
import { useChatChanged } from "@/components/dispatch/useChatChanged";
import { fetchOrderChat, readOrderChat, sendOrderChat, type OrderChat as Chat } from "@/lib/staffChat";

/** The buyer's messages with whoever is bringing the order. Hidden until someone is. */
export default function OrderChat({ orderId, status }: { orderId: string; status: string | undefined }) {
  const t = useTranslations();
  const [chat, setChat] = useState<Chat | null>(null);
  const asked = useRef(0);

  const show = useCallback(
    async (get: () => Promise<Chat>) => {
      const mine = ++asked.current;
      const c = await get();
      if (mine !== asked.current) return;
      setChat(c);
      const last = c.messages.at(-1);
      if (c.unread > 0 && last && document.visibilityState === "visible") await readOrderChat(orderId, last.id);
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

  if (!chat || (!chat.canSend && chat.messages.length === 0)) return null;
  return (
    <section className="border-2 border-deep-navy rounded-xl p-6 bg-surface-container-lowest">
      <h2 className="font-semibold text-on-surface mb-3">
        {chat.driverCode ? t("dispatch.chat.withDriver", { code: chat.driverCode }) : t("dispatch.chat.withDriverPast")}
      </h2>
      <MessageBox
        messages={chat.messages}
        canSend={chat.canSend}
        closedText={t("dispatch.chat.closedBuyer")}
        onSend={(text) => show(() => sendOrderChat(orderId, text))}
      />
    </section>
  );
}
