import type { Metadata } from "next";
import OfferPopup from "@/components/dispatch/OfferPopup";
import StaffHeader from "@/components/StaffHeader";

export const metadata: Metadata = { title: "Cổng shipper - ShopIn" };

export default function ShipperLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <StaffHeader portal="shipper" />
      {children}
      <OfferPopup />
    </>
  );
}
