"use client";

import { usePathname } from "next/navigation";
import ChatWidget from "@/components/ChatWidget";
import SocketProvider from "@/components/SocketProvider";
import CallProvider from "@/components/call/CallProvider";
import { isStaffKind, kindFromPath } from "@/lib/auth";

/**
 * Chat, calls and the live socket for buyers, shops and admins. The hub and
 * shipper portals render without them: the server refuses staff accounts there.
 */
export default function CustomerServices({ children }: { children: React.ReactNode }) {
  if (isStaffKind(kindFromPath(usePathname()))) return <>{children}</>;
  return (
    <SocketProvider>
      <CallProvider>
        {children}
        <ChatWidget />
      </CallProvider>
    </SocketProvider>
  );
}
