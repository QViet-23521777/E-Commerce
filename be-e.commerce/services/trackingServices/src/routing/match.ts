export type HubRef = {
  id: string;
  code: string;
  type: "pickup" | "sorting" | "delivery" | "customs";
  country: string;
  provinceKeys: string[];
  handlingMin: number;
  /** Where the hub is; used to pick the hub nearest a buyer's map pin. */
  lat?: number;
  lng?: number;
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

// Great-circle distance; local so routing does not import the GPS module.
const distanceKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }): number => {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};

// A foreign pickup hub matches by text only when the candidate also names its
// country, so "Seoul BBQ, Hà Nội" or "Tokyo Mart" is not mistaken for Seoul/Tokyo.
const COUNTRY_WORDS: Record<string, string[]> = {
  CN: ["trung quoc", "china", "guangdong", "quang dong"],
  KR: ["han quoc", "korea"],
  JP: ["nhat ban", "japan"],
};

const namesCountry = (text: string, country: string): boolean =>
  (COUNTRY_WORDS[country] ?? []).some((w) => text.includes(asWords(w)));

export const matchHub = (
  candidates: string[],
  hubs: HubRef[],
  fallbackCode = "HCM-Q7",
  opts: { vnOnly?: boolean; near?: { lat: number; lng: number } } = {},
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
      if (hub.country !== "VN" && !namesCountry(text, hub.country)) continue;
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
  // The text names no province we serve: a map pin, when there is one, says
  // better than a fixed default which delivery hub is closest to the buyer.
  if (opts.near) {
    const near = opts.near;
    let closest: HubRef | null = null;
    let closestKm = Infinity;
    for (const hub of routable) {
      if (hub.type !== "delivery" || hub.lat === undefined || hub.lng === undefined) continue;
      const km = distanceKm(near, { lat: hub.lat, lng: hub.lng });
      if (km < closestKm) {
        closest = hub;
        closestKm = km;
      }
    }
    if (closest) return closest;
  }
  const fallback = routable.find((h) => h.code === fallbackCode);
  if (!fallback) throw new Error(`Fallback hub ${fallbackCode} not found`); // i18n-ignore config error, logged only
  return fallback;
};
