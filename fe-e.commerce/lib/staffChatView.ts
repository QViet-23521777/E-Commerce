import type { ChatThread, StaffChatPortal } from "./staffChat";

// How conversations are ordered and marked; no calls here.

export const unreadTotal = (threads: readonly ChatThread[]): number => threads.reduce((n, t) => n + t.unread, 0);

/** Whether this conversation is with the reader's own side: their hub now, or a driver of their hub. */
export const isOwn = (t: ChatThread, myHubCode: string | undefined): boolean =>
  t.ownDriver || (t.with === "hub" && t.hubCode !== null && t.hubCode === myHubCode);

/** The driver's present hub on top, whatever was said since; the rest stay newest first. */
export const ownHubFirst = (threads: readonly ChatThread[], myHubCode: string | undefined): ChatThread[] => {
  const mine = (t: ChatThread) => t.with === "hub" && isOwn(t, myHubCode);
  return [...threads.filter(mine), ...threads.filter((t) => !mine(t))];
};

/** Lines a press sends, by who writes to whom. */
export const quickKeys = (portal: StaffChatPortal, to: ChatThread["with"]): string[] => {
  if (portal === "hub") return ["whereAreYou", "comeToHub"];
  if (to === "hub") return ["onMyWay", "noAnswer", "runningLate"];
  return to === "buyer" ? ["comingToYou", "arrived"] : [];
};
