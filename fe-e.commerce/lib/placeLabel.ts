// Fixed place names the backend stores as Vietnamese text, mapped to message
// keys. Pure: no imports, so node --test can load it.

/** A message key and its values; the caller translates it with tDesc(). */
export type MsgDesc = { key: string; values?: Record<string, string | number> };

/** The three stored sentences ("Người bán", "Người nhận", "Mô phỏng"), else null. */
export function placeKey(
  text: string,
): "dispatch.place.seller" | "dispatch.place.recipient" | "tracking.note.simulated" | null {
  switch (text) {
    case "Người bán": // i18n-ignore stored value matched here, never shown as is
      return "dispatch.place.seller";
    case "Người nhận": // i18n-ignore stored value matched here, never shown as is
      return "dispatch.place.recipient";
    case "Mô phỏng": // i18n-ignore stored value matched here, never shown as is
      return "tracking.note.simulated";
    default:
      return null;
  }
}

const HUB_TYPES = ["pickup", "sorting", "delivery", "customs"] as const;

/** Key of a hub type's label, or null for a type this app does not know. */
export function hubTypeKey(type: string): `dispatch.hubType.${(typeof HUB_TYPES)[number]}` | null {
  return (HUB_TYPES as readonly string[]).includes(type)
    ? (`dispatch.hubType.${type}` as `dispatch.hubType.${(typeof HUB_TYPES)[number]}`)
    : null;
}
