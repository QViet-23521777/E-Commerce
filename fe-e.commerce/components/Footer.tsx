import Link from "next/link";
import { useTranslations } from "next-intl";

const FOOTER_LINKS: { labelKey: "terms" | "privacy" | "sustainability" | "contact"; href: string }[] = [
  { labelKey: "terms", href: "#" },
  { labelKey: "privacy", href: "#" },
  { labelKey: "sustainability", href: "#" },
  { labelKey: "contact", href: "/contact" },
];

// Imported from client pages too, so it stays a plain (non-async) component.
export default function Footer() {
  const t = useTranslations("footer");
  return (
    <footer className="bg-deep-navy py-12 md:py-20">
      <div className="max-w-[1280px] mx-auto px-10 flex flex-col md:flex-row justify-between items-center gap-10">
        <Link href="/" className="text-2xl font-bold tracking-tighter text-primary-container select-none">
          {/* i18n-ignore store name */}
          ShopIn
        </Link>
        <nav className="flex flex-wrap justify-center gap-x-8 gap-y-3">
          {FOOTER_LINKS.map((link) => (
            <Link
              key={link.labelKey}
              href={link.href}
              className="text-xs font-bold uppercase tracking-widest text-ice-blue/60 hover:text-primary-container transition-colors duration-150 hover:underline underline-offset-8 decoration-2"
            >
              {t(link.labelKey)}
            </Link>
          ))}
        </nav>
        <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-ice-blue/40 text-center">
          {t("copyright")}
        </p>
      </div>
    </footer>
  );
}
