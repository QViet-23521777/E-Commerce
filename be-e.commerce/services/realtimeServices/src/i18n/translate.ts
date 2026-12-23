// Keep in step with gateway/src/i18n/translate.ts (separate Docker build contexts, no shared package).
export type Lang = "vi" | "en";

export interface CatalogEntry {
  key: string;
  vi: string;
  en: string;
  also?: readonly string[];
}

export interface Translated {
  text: string;
  key?: string;
}

export function parseAcceptLanguage(header: string | null | undefined): Lang {
  const tag = (header ?? "").split(/[,;]/)[0].trim().toLowerCase();
  return tag === "en" || tag.startsWith("en-") ? "en" : "vi";
}

const PLACEHOLDER = /\{([A-Za-z_$][\w$]*)\}/g;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

interface Pattern {
  regex: RegExp;
  entry: CatalogEntry;
}

function toPattern(source: string, entry: CatalogEntry): Pattern | null {
  if (!/\{[A-Za-z_$][\w$]*\}/.test(source)) return null;
  let out = "";
  let last = 0;
  const seen = new Set<string>();
  for (const m of source.matchAll(PLACEHOLDER)) {
    // A name may repeat in one pattern; later uses must match the first capture.
    const group = seen.has(m[1]) ? `\\k<${m[1]}>` : `(?<${m[1]}>.+?)`;
    seen.add(m[1]);
    out += escapeRegex(source.slice(last, m.index)) + group;
    last = (m.index ?? 0) + m[0].length;
  }
  out += escapeRegex(source.slice(last));
  return { regex: new RegExp(`^${out}$`), entry };
}

const fill = (template: string, values: Record<string, string>) =>
  template.replace(PLACEHOLDER, (whole, name: string) => values[name] ?? whole);

export function createTranslator(
  entries: readonly CatalogEntry[],
): (text: string, lang: Lang) => Translated {
  const exact = new Map<string, CatalogEntry>();
  const patterns: Pattern[] = [];
  for (const entry of entries) {
    for (const source of [entry.vi, entry.en, ...(entry.also ?? [])]) {
      if (!exact.has(source)) exact.set(source, entry);
      const p = toPattern(source, entry);
      if (p) patterns.push(p);
    }
  }

  return (text, lang) => {
    const hit = exact.get(text);
    if (hit) return { text: hit[lang], key: hit.key };
    for (const { regex, entry } of patterns) {
      const m = regex.exec(text);
      if (m) return { text: fill(entry[lang], m.groups ?? {}), key: entry.key };
    }
    return { text };
  };
}
