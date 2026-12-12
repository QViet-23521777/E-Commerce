import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import ChatWidget from "@/components/ChatWidget";
import SocketProvider from "@/components/SocketProvider";
import CallProvider from "@/components/call/CallProvider";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: "ShopIn - Nordic Frost",
  description: "Premium marketplace for modern organic living.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&display=swap"
        />
      </head>
      {/* suppressHydrationWarning: browser extensions (e.g. ColorZilla's
          `cz-shortcut-listen`, Grammarly, etc.) inject attributes onto <body>
          before React hydrates, which otherwise logs a benign mismatch. */}
      <body
        suppressHydrationWarning
        className={`${inter.variable} ${inter.className} antialiased bg-background text-on-surface`}
      >
        <SocketProvider>
          <CallProvider>
            {children}
            <ChatWidget />
          </CallProvider>
        </SocketProvider>
      </body>
    </html>
  );
}
