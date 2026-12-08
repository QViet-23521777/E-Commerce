export type HubRef = {
  id: string;
  code: string;
  type: "pickup" | "sorting" | "delivery" | "customs";
  country: string;
  provinceKeys: string[];
  handlingMin: number;
};

export const normalizeText = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/đ/g, "d")
    .replace(/\s+/g, " ")
    .trim();

// Normalized text with every non-alphanumeric run turned into one space, padded
// so a key can be matched as a whole-word sequence with a plain substring test.
const asWords = (s: string): string =>
  ` ${normalizeText(s).replace(/[^a-z0-9]+/g, " ").trim()} `;

export const matchHub = (
  candidates: string[],
  hubs: HubRef[],
  fallbackCode = "HCM-Q7",
  opts: { vnOnly?: boolean } = {},
): HubRef => {
  const routable = hubs.filter(
    (h) =>
      (h.type === "pickup" || h.type === "delivery") && (!opts.vnOnly || h.country === "VN"),
  );
  for (const candidate of candidates) {
    const text = asWords(candidate);
    if (text.trim() === "") continue;
    let best: HubRef | null = null;
    let bestLen = 0;
    for (const hub of routable) {
      for (const key of hub.provinceKeys) {
        const k = asWords(key);
        if (k.trim() !== "" && k.length > bestLen && text.includes(k)) {
          best = hub;
          bestLen = k.length;
        }
      }
    }
    if (best) return best;
  }
  const fallback = routable.find((h) => h.code === fallbackCode);
  if (!fallback) throw new Error(`Fallback hub ${fallbackCode} not found`);
  return fallback;
};
