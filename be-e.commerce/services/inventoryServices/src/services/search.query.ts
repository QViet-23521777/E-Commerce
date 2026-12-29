// Turns what a shopper typed into LIKE patterns. No SQL here: the patterns hold
// only letters, digits, spaces and our own "%", and are sent as bound values.
import { STOP_WORDS, WORD_GROUPS } from "./search.dictionary";

export const MAX_QUERY_CHARS = 100;
export const MAX_WORDS = 8;
const LONGEST_PHRASE = 5; // words
/** From this length a word may also match inside another one ("iphone13", "ball" in "basketball"). */
const MIN_INSIDE = 4;

/** Lower case, no accents, đ → d, everything but letters and digits is one space. */
export const foldText = (s: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const squash = (s: string) => s.replace(/ /g, "");

interface Entry {
  terms: Set<string>;
  starts: Set<string>;
  english: boolean;
}

/** Without spaces but with its accents. */
const accented = (s: string) => s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

// Keys have no spaces, so "dien thoai", "dienthoai" and "di en thoai" all hit.
const dictionary = new Map<string, Entry>();
// The same by accented spelling: someone who types "đèn" means a lamp, not "đen" (black).
const spelled = new Map<string, Entry>();

const addWord = (map: Map<string, Entry>, key: string, terms: string[], starts: string[], english: boolean) => {
  const entry = map.get(key) ?? { terms: new Set<string>(), starts: new Set<string>(), english: false };
  for (const t of terms) entry.terms.add(t);
  for (const s of starts) entry.starts.add(s);
  entry.english ||= english;
  map.set(key, entry);
};
for (const g of WORD_GROUPS) {
  const vi = g.vi.map(foldText);
  const en = g.en.map(foldText);
  const starts = (g.starts ?? []).map(foldText);
  for (const natural of [...g.vi, ...g.en]) {
    const word = foldText(natural);
    // An English word is precise: "shirt" must not also bring jackets because "áo" does.
    const english = en.includes(word) && !vi.includes(word);
    const terms = english ? [word, ...vi] : [...vi, ...en];
    const own = !english || word === en[0] ? starts : [];
    addWord(dictionary, squash(word), terms, own, en.includes(word));
    if (accented(natural) !== squash(word)) addWord(spelled, accented(natural), terms, own, false);
  }
}
const stopWords = new Set(STOP_WORDS.flatMap((w) => [accented(w), squash(foldText(w))]));

/** Typed text: `raw` keeps the accents, `text` does not. Neither has spaces. */
type Piece = { raw: string; text: string };
const lookUp = (p: Piece) => spelled.get(p.raw) ?? dictionary.get(p.text);
/** "cho" is filler, "chó" is a dog. */
const isStop = (p: Piece) => stopWords.has(p.raw);

export interface SearchUnit {
  /** What was typed, without spaces. */
  text: string;
  /** Patterns for the padded name and type. */
  words: string[];
  /** Patterns for the padded description. */
  description: string[];
  /** Pattern for the name without spaces. */
  inside: string | null;
  /** The same text read as several glued words ("giaynike"): all of them must match. */
  split: SearchUnit[] | null;
}

export interface SearchQuery {
  /** The whole query without spaces. */
  text: string;
  units: SearchUnit[];
  /** Names equal to the query, padded. */
  exact: string[];
}

const plurals = (t: string) => [t, `${t}s`, ...(t.endsWith("y") ? [`${t.slice(0, -1)}ies`] : [])];
const inside = (t: string) => (t.length >= MIN_INSIDE ? `%${t}%` : null);

const literal = (text: string): SearchUnit => ({
  text,
  words: [text.length === 1 ? `% ${text} %` : `% ${text}%`],
  description: [text.length < 3 ? `% ${text} %` : `% ${text}%`],
  inside: inside(text),
  split: null,
});

const fromDictionary = (text: string, entry: Entry): SearchUnit => {
  const whole = [...entry.terms].flatMap(plurals).map((t) => `% ${t} %`);
  return {
    text,
    words: [...whole, ...[...entry.starts].map((s) => ` ${s}%`)],
    description: whole,
    inside: entry.english ? inside(text) : null,
    split: null,
  };
};

const unitFor = (piece: Piece): SearchUnit => {
  const { text } = piece;
  const entry = lookUp(piece);
  if (entry) return fromDictionary(text, entry);
  const unit = literal(text);
  for (let cut = text.length - 2; cut >= 2; cut--) {
    const head = dictionary.get(text.slice(0, cut));
    if (!head) continue;
    const rest = text.slice(cut);
    const tail = dictionary.get(rest);
    unit.split = [fromDictionary(text.slice(0, cut), head), tail ? fromDictionary(rest, tail) : literal(rest)];
    break;
  }
  return unit;
};

const join = (words: Piece[]): Piece => ({
  raw: words.map((w) => w.raw).join(""),
  text: words.map((w) => w.text).join(""),
});

/** null = nothing to look for (only spaces or punctuation). */
export const parseQuery = (raw: unknown): SearchQuery | null => {
  const typed = String(raw ?? "").slice(0, MAX_QUERY_CHARS);
  if (typed.includes("\u0000")) return null; // never a real search
  const words: Piece[] = typed
    .normalize("NFC")
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .flatMap((w) => foldText(w).split(" ").filter(Boolean).map((text) => ({ raw: accented(w), text })))
    .slice(0, MAX_WORDS);
  if (words.length === 0) return null;

  const pieces: Piece[] = [];
  for (let i = 0; i < words.length; ) {
    let used = 1;
    for (let n = Math.min(LONGEST_PHRASE, words.length - i); n >= 1; n--) {
      const joined = join(words.slice(i, i + n));
      if (lookUp(joined) || isStop(joined)) {
        used = n;
        break;
      }
    }
    pieces.push(join(words.slice(i, i + used)));
    i += used;
  }
  const kept = pieces.filter((p) => !isStop(p));
  const used = kept.length ? kept : pieces;
  const units = used.map(unitFor);
  const exact = [words.map((w) => w.text).join(" ")];
  if (used.length === 1) exact.push(...(lookUp(used[0])?.terms ?? []));
  return { text: units.map((u) => u.text).join(""), units, exact: exact.map((t) => ` ${t} `) };
};

/** Does a shop's name answer this one word? Only what was typed counts, not its translations. */
export const shopHasWord = (foldedName: string, text: string) =>
  ` ${foldedName}`.includes(` ${text}`) || (text.length >= MIN_INSIDE && squash(foldedName).includes(text));

export const shopHasAll = (foldedName: string, text: string) =>
  text.length >= MIN_INSIDE && squash(foldedName).includes(text);
