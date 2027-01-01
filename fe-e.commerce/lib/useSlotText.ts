import { useTranslations } from "next-intl";
import { slotPart } from "./redelivery";
import { useFormat } from "./useFormat";

/** Says when a slot is, like "chiều 31 thg 12". */
export function useSlotText(): (from: string) => string {
  const t = useTranslations("redelivery.slot");
  const { day } = useFormat();
  return (from) => t(slotPart(from), { day: day(from) });
}
