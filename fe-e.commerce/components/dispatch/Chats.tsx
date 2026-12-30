"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  fetchChat,
  fetchChats,
  openChat,
  readChat,
  sendChat,
  type ChatHub,
  type ChatTarget,
  type ChatThread,
  type OpenedChat,
  type StaffChatPortal,
} from "@/lib/staffChat";
import { isOwn, ownHubFirst, quickKeys, unreadTotal } from "@/lib/staffChatView";
import { errorNotice } from "@/lib/dispatch";
import { shortOrderId } from "@/lib/hubList";
import { noticeText, type Notice } from "@/lib/i18nKeys";
import MessageBox from "./MessageBox";
import { CARD, FIELD, SECONDARY } from "./styles";
import { useChatChanged } from "./useChatChanged";

type Props = {
  portal: StaffChatPortal;
  /** The hub the reader belongs to now. */
  hub: ChatHub;
  /** Someone picked elsewhere on the page; a new object opens their conversation. */
  target: ChatTarget | null;
  onUnread: (count: number) => void;
};

const CHATS_ID = "chats";
const toChats = () => document.getElementById(CHATS_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });

/** Every conversation of a hub or a driver, and the one being read. */
export default function Chats({ portal, hub, target, onUnread }: Props) {
  const t = useTranslations();
  // Keys are picked at run time by the helpers; the test checks each one exists.
  const say = t as unknown as (key: string) => string;
  const [threads, setThreads] = useState<ChatThread[] | null>(null);
  const [hubs, setHubs] = useState<ChatHub[]>([]);
  const [opened, setOpened] = useState<OpenedChat | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<Notice | null>(null);
  const openId = useRef<string | null>(null);
  /** Only the answer to the latest question is shown. */
  const asked = useRef(0);

  const loadList = useCallback(async () => {
    const all = await fetchChats(portal);
    setThreads(all.threads);
    setHubs(all.hubs ?? []);
    onUnread(unreadTotal(all.threads));
  }, [portal, onUnread]);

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

  const open = useCallback(
    (to: ChatTarget | { id: string }) => {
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
    open(target);
    toChats();
  }, [target, open]);

  if (!threads) return null;

  const titleOf = (c: ChatThread) => (c.with === "buyer" ? t("dispatch.chat.buyerOf", { order: shortOrderId(c.title) }) : c.title);
  const list = portal === "shipper" ? ownHubFirst(threads, hub.code) : threads;
  const noOwnYet = portal === "shipper" && !threads.some((c) => c.with === "hub" && c.hubCode === hub.code);

  return (
    <section id={CHATS_ID} className={`${CARD} p-5 scroll-mt-20`}>
      <h2 className="font-semibold text-on-surface mb-3">{t("dispatch.chat.title")}</h2>
      <div className="grid gap-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start">
        <div className="space-y-3 min-w-0">
          <ul className="space-y-1.5 max-h-96 overflow-y-auto">
            {noOwnYet && (
              <Row portal={portal} title={hub.name} own on={opened?.hubCode === hub.code} onClick={() => open({ hubCode: hub.code })} />
            )}
            {list.map((c) => (
              <Row
                key={c.id}
                portal={portal}
                title={titleOf(c)}
                own={isOwn(c, hub.code)}
                on={opened?.id === c.id}
                onClick={() => open({ id: c.id })}
                last={c.last}
                unread={c.unread}
              />
            ))}
          </ul>
          {threads.length === 0 && portal === "hub" && <p className="text-sm text-on-surface-variant">{t("dispatch.chat.none")}</p>}
          {portal === "shipper" && (
            <select
              value=""
              onChange={(e) => e.target.value && open({ hubCode: e.target.value })}
              aria-label={t("dispatch.chat.otherHub")}
              className={FIELD}
            >
              <option value="">{t("dispatch.chat.otherHub")}</option>
              {hubs
                .filter((h) => h.code !== hub.code)
                .map((h) => (
                  <option key={h.code} value={h.code}>
                    {h.name}
                  </option>
                ))}
            </select>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              open({ driverCode: code.trim() });
            }}
            className="flex gap-2"
          >
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              maxLength={20}
              placeholder={t("dispatch.chat.driverCode")}
              aria-label={t("dispatch.chat.driverCode")}
              className={FIELD}
            />
            <button type="submit" disabled={!code.trim()} className={`${SECONDARY} shrink-0`}>
              {t("dispatch.chat.start")}
            </button>
          </form>
          {error && (
            <p role="alert" className="text-sm text-error">
              {noticeText(t, error)}
            </p>
          )}
        </div>
        {opened ? (
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-semibold text-deep-navy mb-3">
              {titleOf(opened)} {isOwn(opened, hub.code) && <OwnLabel portal={portal} />}
            </p>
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
          </div>
        ) : (
          <p className="text-sm text-on-surface-variant">{t("dispatch.chat.pick")}</p>
        )}
      </div>
    </section>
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

function Row({
  portal,
  title,
  own,
  on,
  onClick,
  last,
  unread = 0,
}: {
  portal: StaffChatPortal;
  title: string;
  own: boolean;
  on: boolean;
  onClick: () => void;
  last?: ChatThread["last"];
  unread?: number;
}) {
  const t = useTranslations();
  return (
    <li>
      <button
        onClick={onClick}
        aria-pressed={on}
        className={`w-full text-left px-3 py-2 rounded-lg border-2 ${on ? "border-deep-navy" : "border-deep-navy/15 hover:border-deep-navy/40"} ${own ? "bg-amber-50" : ""}`}
      >
        <span className="flex items-center gap-2">
          <span className="min-w-0 truncate text-sm font-semibold text-deep-navy">{title}</span>
          {own && <OwnLabel portal={portal} />}
          {unread > 0 && (
            <span className="ml-auto shrink-0 min-w-5 px-1.5 py-0.5 rounded-full bg-error text-white text-[11px] font-bold text-center">
              <span aria-hidden>{unread}</span>
              <span className="sr-only">{t("dispatch.chat.unread", { count: unread })}</span>
            </span>
          )}
        </span>
        {last && (
          <span className="block truncate text-xs text-on-surface-variant mt-0.5">
            {last.mine ? t("dispatch.chat.you", { text: last.text }) : last.text}
          </span>
        )}
      </button>
    </li>
  );
}

/** Says at the top of the page that messages wait further down. */
export function UnreadLink({ count }: { count: number }) {
  const t = useTranslations();
  if (count === 0) return null;
  return (
    <button onClick={toChats} className="mb-4 w-full text-left rounded-xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-sm font-semibold text-deep-navy">
      {t("dispatch.chat.unread", { count })}
    </button>
  );
}
