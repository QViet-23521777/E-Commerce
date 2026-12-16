"use client";

import { usePathname } from "next/navigation";
import ChatWidget from "@/components/ChatWidget";
import SocketProvider from "@/components/SocketProvider";
import CallProvider from "@/components/call/CallProvider";
import { isStaffKind, kindFromPath } from "@/lib/auth";

/**
 * Chat, calls and the live socket for buyers, shops and admins. The hub and
 * shipper portals only listen on the socket: the server gives them nothing else.
 */
export default function CustomerServices({ children }: { children: React.ReactNode }) {
  if (isStaffKind(kindFromPath(usePathname()))) return <SocketProvider>{children}</SocketProvider>;
  return (
    <SocketProvider>
      <CallProvider>
        {children}
        <ChatWidget />
      </CallProvider>
    </SocketProvider>
  );
}
