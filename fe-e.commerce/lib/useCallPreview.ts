import { useTranslations } from "next-intl";
import { callPreviewKey } from "./callPreview";

/** Translates a stored call summary ("Cuộc gọi nhỡ"…); any other text comes back as it is. */
export function useCallPreview() {
  const t = useTranslations();
  return (text: string): string => {
    const p = callPreviewKey(text);
    // The key is built at runtime (from a fixed set in callPreview.ts), so one cast here.
    return p ? t(p.key as Parameters<typeof t>[0], p.values) : text;
  };
}
