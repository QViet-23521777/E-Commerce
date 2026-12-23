import Link from "next/link";
import { getTranslations } from "next-intl/server";

// Replaces Next's built-in 404, whose text is English only.
export default async function NotFound() {
  const t = await getTranslations("notFoundPage");
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <main className="flex-1 flex items-center justify-center px-10 py-24">
        <div className="text-center space-y-3">
          <p className="text-headline-md font-bold text-deep-navy">{t("title")}</p>
          <p className="text-sm text-on-surface-variant">{t("body")}</p>
          <Link
            href="/"
            className="inline-block mt-4 h-11 px-6 bg-primary-container text-deep-navy text-sm font-bold rounded-xl border-2 border-transparent hover:border-deep-navy"
          >
            {t("back")}
          </Link>
        </div>
      </main>
    </div>
  );
}
