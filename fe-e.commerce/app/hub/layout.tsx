import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import StaffHeader from "@/components/StaffHeader";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("staff.meta");
  return { title: t("hubTitle") };
}

export default function HubLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <StaffHeader portal="hub" />
      {children}
    </>
  );
}
