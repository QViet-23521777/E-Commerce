import type { Metadata } from "next";
import StaffHeader from "@/components/StaffHeader";

export const metadata: Metadata = { title: "Cổng kho - ShopIn" };

export default function HubLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <StaffHeader portal="hub" />
      {children}
    </>
  );
}
