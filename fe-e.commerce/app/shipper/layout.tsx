import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import OfferPopup from "@/components/dispatch/OfferPopup";
import StaffHeader from "@/components/StaffHeader";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("staff.meta");
  return { title: t("shipperTitle") };
}

export default function ShipperLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <StaffHeader portal="shipper" />
      {children}
      <OfferPopup />
    </>
  );
}
