"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { AnimatePresence } from "motion/react";
import { MessageCircle, Search, X } from "lucide-react";
import {
  fetchChat,
  fetchChats,
  openChat,
  readChat,
  sendChat,
  type ChatHub,
  type ChatTarget,
  type ChatThread,
  type Goods,
  type OpenedChat,
  type StaffChatPortal,
} from "@/lib/staffChat";
import { chatRows, quickKeys, threadRow, unreadTotal, type ChatPerson, type ChatRow } from "@/lib/staffChatView";
import { chatTimeLabelFor } from "@/lib/chatTime";
import { errorNotice } from "@/lib/dispatch";
import { shortOrderId } from "@/lib/orderCode";
import { noticeText, type Notice } from "@/lib/i18nKeys";
import { useFormat } from "@/lib/useFormat";
import { ChatAvatar, ChatWindow } from "./ChatWindow";
import MessageBox from "./MessageBox";
import OrderStrip from "./OrderStrip";
import { useChatChanged } from "./useChatChanged";

type Props = {
  portal: StaffChatPortal;
  /** The hub the reader belongs to now. */
  hub: ChatHub;
  /** Whom the page knows they may write to. */
  people: ChatPerson[];
  /** Someone picked elsewhere on the page; a new object opens their conversation. */
  target: ChatTarget | null;
  /** Leaves room for a bar at the bottom of the screen. */
  raised?: boolean;
};

/** The round chat button of a hub or a driver, with every conversation behind it. */
export default function Chats({ portal, hub, people, target, raised = false }: Props) {
  const t = useTranslations();
  // Keys are picked at run time by the helpers; the test checks each one exists.
  const say = t as unknown as (key: string) => string;
  const [open, setOpen] = useState(false);
  const [threads, setThreads] = useState<ChatThread[] | null>(null);
  const [hubs, setHubs] = useState<ChatHub[]>([]);
  const [goods, setGoods] = useState<Record<string, Goods[]>>({});
  const [opened, setOpened] = useState<OpenedChat | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<Notice | null>(null);
  /** The conversation on screen; null while the list or nothing is shown. */
  const openId = useRef<string | null>(null);
  /** Only the answer to the latest question is shown. */
  const asked = useRef(0);

  const loadList = useCallback(async () => {
    const all = await fetchChats(portal);
    setThreads(all.threads);
    setHubs(all.hubs ?? []);
    setGoods(all.goods ?? {});
  }, [portal]);

  const show = useCallback(
    async (get: () => Promise<OpenedChat>) => {
      const mine = ++asked.current;
      const chat = await get();
      if (mine !== asked.current) return;
      openId.current = chat.id;
      setOpened(chat);
      const last = chat.messages.at(-1);
      if (chat.unread > 0 && last && document.visibilityState === "visible") await readChat(portal, chat.id, last.id);
    },
    [portal],
  );

  const refresh = useCallback(() => {
    const chatId = openId.current;
    (chatId ? show(() => fetchChat(portal, chatId)) : Promise.resolve())
      .then(loadList)
      .catch(() => {
        // Offline, or a server without messages: keep what is shown.
      });
  }, [portal, show, loadList]);
  useChatChanged(refresh);

  /** Back to the list; an answer still on its way no longer opens or marks anything. */
  const leave = useCallback(() => {
    asked.current++;
    openId.current = null;
    setOpened(null);
    setError(null);
  }, []);
  const close = () => {
    leave();
    setSearch("");
    setOpen(false);
  };

  const enter = useCallback(
    (to: ChatRow["open"]) => {
      setError(null);
      show(() => ("id" in to ? fetchChat(portal, to.id) : openChat(portal, to)))
        .then(loadList)
        .catch((e) => setError(errorNotice(e, "dispatch.chat.openFailed")));
    },
    [portal, show, loadList],
  );
  useEffect(() => {
    if (!target) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a press elsewhere on the page opens it
    leave();
    setOpen(true);
    enter(target);
  }, [target, leave, enter]);

  const rows = useMemo(() => chatRows(portal, hub, threads ?? [], hubs, people, search), [portal, hub, threads, hubs, people, search]);

  if (!threads) return null;

  const unread = unreadTotal(threads);
  const titleOf = (r: ChatRow) => r.name ?? (r.with === "buyer" ? t("dispatch.chat.buyer") : r.ref!);
  const noteOf = (r: ChatRow) => {
    if (r.with === "hub") return null;
    if (r.with === "buyer") {
      const order = shortOrderId(r.ref!);
      const [first, ...rest] = goods[r.ref!] ?? [];
      if (!first) return t("dispatch.chat.buyerOf", { order });
      return `${order} · ${rest.length > 0 ? t("dispatch.chat.goodsAnd", { name: first.name, n: rest.length }) : first.name}`;
    }
    return r.name ? t("dispatch.chat.driverOf", { code: r.ref! }) : t("dispatch.chat.driver");
  };
  const current = opened && threadRow(opened, hub.code, people);
  const row = (r: ChatRow) => (
    <Row key={r.key} title={titleOf(r)} note={noteOf(r)} row={r} label={r.own ? <OwnLabel portal={portal} /> : null} onClick={() => enter(r.open)} />
  );

  return (
    <div className={`fixed ${raised ? "bottom-24" : "bottom-6"} right-4 sm:right-6 z-[1000]`}>
      <AnimatePresence>
        {open && (
          <ChatWindow
            who={current?.with}
            title={current ? titleOf(current) : t("dispatch.chat.title")}
            note={current && (current.with === "buyer" ? t("dispatch.chat.receiver") : noteOf(current))}
            label={current?.own && <OwnLabel portal={portal} />}
            onBack={current ? leave : undefined}
            onClose={close}
          >
            {opened?.with === "buyer" && (
              <OrderStrip
                key={`order-${opened.title}`}
                orderId={opened.title}
                goods={goods[opened.title] ?? []}
                address={people.flatMap((p) => ("orderId" in p && p.orderId === opened.title ? [p.address] : []))[0]}
              />
            )}
            {opened ? (
              <MessageBox
                key={opened.id}
                messages={opened.messages}
                canSend={opened.canSend}
                closedText={t(opened.with === "buyer" ? "dispatch.chat.closedOrder" : "dispatch.chat.closedDriver")}
                quick={quickKeys(portal, opened.with).map((k) => say(`dispatch.chat.quick.${k}`))}
                onSend={async (text) => {
                  await show(() => sendChat(portal, opened.id, text));
                  await loadList().catch(() => {});
                }}
              />
            ) : (
              <>
                <div className="relative px-3 py-2.5 border-b border-outline-variant shrink-0">
                  <Search aria-hidden className="absolute left-6 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-on-surface-variant pointer-events-none" />
                  <input
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setError(null);
                    }}
                    maxLength={60}
                    placeholder={t(portal === "hub" ? "dispatch.chat.searchHub" : "dispatch.chat.searchShipper")}
                    aria-label={t(portal === "hub" ? "dispatch.chat.searchHub" : "dispatch.chat.searchShipper")}
                    className="w-full border border-outline-variant rounded-lg pl-9 pr-3 py-2 text-sm bg-transparent text-on-surface placeholder:text-on-surface-variant outline-none focus:border-deep-navy"
                  />
                </div>
                {error && (
                  <p role="alert" className="px-4 py-2 text-sm text-error shrink-0">
                    {noticeText(t, error)}
                  </p>
                )}
                <div className="flex-1 overflow-y-auto">
                  <ul>{rows.talks.map(row)}</ul>
                  {rows.others.length > 0 && (
                    <>
                      <p className="px-4 pt-4 pb-1.5 text-xs font-semibold text-on-surface-variant">{t("dispatch.chat.others")}</p>
                      <ul>{rows.others.map(row)}</ul>
                    </>
                  )}
                  {rows.talks.length + rows.others.length === 0 && (
                    <p className="px-6 py-10 text-center text-sm text-on-surface-variant">{t("dispatch.chat.notFound")}</p>
                  )}
                </div>
              </>
            )}
          </ChatWindow>
        )}
      </AnimatePresence>
      <button
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-label={open ? t("dispatch.chat.close") : unread > 0 ? t("dispatch.chat.unread", { count: unread }) : t("dispatch.chat.open")}
        className="relative w-14 h-14 bg-deep-navy text-primary-container rounded-full flex items-center justify-center border-2 border-primary-container/20 hover:border-primary-container/50 active:scale-[0.92] transition"
        style={{ boxShadow: "0 8px 24px rgba(0,26,65,0.3)" }}
      >
        {open ? <X className="w-5 h-5" /> : <MessageCircle className="w-5 h-5" />}
        {!open && unread > 0 && (
          <span aria-hidden className="absolute -top-1 -right-1 min-w-5 h-5 px-1 bg-error text-white rounded-full flex items-center justify-center text-[11px] font-bold border-2 border-white">
            {unread}
          </span>
        )}
      </button>
    </div>
  );
}

/** Marks the driver's present hub, or a driver of this hub. */
function OwnLabel({ portal }: { portal: StaffChatPortal }) {
  const t = useTranslations();
  return (
    <span className="shrink-0 px-2 py-0.5 rounded-full bg-amber-300 text-deep-navy text-[11px] font-bold">
      {t(portal === "hub" ? "dispatch.chat.ownDriver" : "dispatch.chat.ownHub")}
    </span>
  );
}

function Row({ title, note, row, label, onClick }: { title: string; note: string | null; row: ChatRow; label: React.ReactNode; onClick: () => void }) {
  const t = useTranslations();
  const { time, date } = useFormat();
  const last = row.thread?.last;
  const unread = row.thread?.unread ?? 0;
  const when = last ? chatTimeLabelFor(last.at, { time, date }) : null;
  return (
    <li>
      <button
        onClick={onClick}
        className={`w-full text-left flex items-center gap-3 px-4 py-3 border-b border-outline-variant/50 transition-colors ${row.own && row.with === "hub" ? "bg-amber-50 hover:bg-amber-100" : "hover:bg-surface-container"}`}
      >
        <ChatAvatar who={row.with} />
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-2">
            <span className="min-w-0 truncate text-sm font-semibold text-on-surface">{title}</span>
            {when && <span className="ml-auto shrink-0 text-[11px] text-on-surface-variant">{"key" in when ? t(when.key) : when.text}</span>}
          </span>
          {(note || label) && (
            <span className="flex items-center gap-2 text-xs text-on-surface-variant mt-0.5">
              {note && <span className="min-w-0 truncate">{note}</span>}
              {label}
            </span>
          )}
          {last && (
            <span className={`block truncate text-xs mt-0.5 ${unread > 0 ? "font-semibold text-on-surface" : "text-on-surface-variant"}`}>
              {last.mine ? t("dispatch.chat.you", { text: last.text }) : last.text}
            </span>
          )}
        </span>
        {unread > 0 && (
          <span className="shrink-0 min-w-5 px-1.5 py-0.5 rounded-full bg-error text-white text-[11px] font-bold text-center">
            <span aria-hidden>{unread}</span>
            <span className="sr-only">{t("dispatch.chat.unread", { count: unread })}</span>
          </span>
        )}
      </button>
    </li>
  );
}
