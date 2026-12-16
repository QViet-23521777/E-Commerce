// Content-based recommendations: which catalogue products resemble what a user
// looked at, searched for and bought. Pure functions, no database or Redis.
// Design: docs/superpowers/specs/2026-12-15-recommendation-api-design.md

export type CatalogItem = { id: string; name: string; description: string; type: string | null; numPurchases: number };
export type Signal = {
  activity: "view" | "click" | "buy" | "search";
  productId?: string;
  keyword?: string;
  count: number;
  lastAt: Date;
};

/** Sparse TF-IDF vector: word -> weight. */
type Vector = Map<string, number>;
type Entry = { id: string; name: string; type: string; vector: Vector; numPurchases: number; popularity: number };
export type CatalogIndex = { entries: Entry[]; byId: Map<string, Entry>; idf: Map<string, number> };

const ACTIVITY_WEIGHT = { view: 1, click: 0.5, search: 2, buy: 3 } as const;
const HALF_LIFE_DAYS = 14;
/**
 * An interest below this share of the history gets no places of its own. With
 * more than five interests the bar drops to half the average share: a fixed 10%
 * would let one interest at 11% push out nine others at 9.9%.
 */
const MIN_SHARE = 0.1;
const SAME_TYPE_BONUS = 0.1;
const POPULARITY_BONUS = 0.1;

/** Lower case, no accents ("đ" has no decomposition, so it is mapped by hand). */
const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/đ/g, "d");
const words = (text: string) => new Set(plain(text).match(/[\p{L}\p{N}]{2,}/gu) ?? []);

/** Unit-length vector of the words the catalogue knows; empty when there are none. */
const toVector = (text: string, idf: Map<string, number>): Vector => {
  const v: Vector = new Map();
  let norm = 0;
  for (const w of words(text)) {
    const x = idf.get(w);
    if (!x) continue;
    v.set(w, x);
    norm += x * x;
  }
  norm = Math.sqrt(norm);
  for (const [w, x] of v) v.set(w, x / norm);
  return v;
};

const dot = (a: Vector, b: Vector): number => {
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  let sum = 0;
  for (const [w, x] of small) sum += x * (large.get(w) ?? 0);
  return sum;
};

const addScaled = (target: Vector, v: Vector, k: number) => {
  for (const [w, x] of v) target.set(w, (target.get(w) ?? 0) + k * x);
};

export const buildIndex = (items: CatalogItem[]): CatalogIndex => {
  const df = new Map<string, number>();
  for (const p of items) for (const w of words(`${p.name} ${p.description}`)) df.set(w, (df.get(w) ?? 0) + 1);
  const idf = new Map([...df].map(([w, n]) => [w, Math.log(items.length / n)]));
  const mostSold = items.reduce((m, p) => Math.max(m, p.numPurchases), 1);
  const entries = items.map((p) => ({
    id: p.id,
    name: plain(p.name).trim(),
    type: p.type ?? "",
    vector: toVector(`${p.name} ${p.description}`, idf),
    numPurchases: p.numPurchases,
    popularity: 1 + (POPULARITY_BONUS * Math.max(0, p.numPurchases)) / mostSold,
  }));
  return { entries, byId: new Map(entries.map((e) => [e.id, e])), idf };
};

/** The vector and broad type a signal stands for, or null when it matches nothing. */
const resolve = (index: CatalogIndex, s: Signal): { vector: Vector; type: string } | null => {
  if (s.activity !== "search") return index.byId.get(s.productId ?? "") ?? null;
  const vector = toVector(s.keyword ?? "", index.idf);
  let best: Entry | null = null;
  let score = 0;
  for (const e of index.entries) {
    const x = dot(vector, e.vector);
    if (x > score) [best, score] = [e, x];
  }
  return best && { vector, type: best.type };
};

const weightOf = (s: Signal, now: Date) => {
  const days = Math.max(0, (now.getTime() - s.lastAt.getTime()) / 86_400_000);
  return ACTIVITY_WEIGHT[s.activity] * (1 + Math.log(Math.max(1, s.count))) * 0.5 ** (days / HALF_LIFE_DAYS);
};

type Interest = { type: string; weight: number; query: Vector };

/** Places per interest, proportional to its weight (largest remainder). */
const shareOut = (interests: Interest[], limit: number): { interest: Interest; places: number }[] => {
  const total = interests.reduce((s, i) => s + i.weight, 0);
  const minShare = Math.min(MIN_SHARE, 0.5 / interests.length);
  // Never empty: the largest interest is at least average.
  const kept = interests.filter((i) => i.weight / total >= minShare);
  const keptTotal = kept.reduce((s, i) => s + i.weight, 0);
  const shares = kept.map((interest) => {
    const exact = (limit * interest.weight) / keptTotal;
    return { interest, places: Math.floor(exact), rest: exact % 1 };
  });
  const left = limit - shares.reduce((s, x) => s + x.places, 0);
  for (const x of [...shares].sort((a, b) => b.rest - a.rest).slice(0, left)) x.places += 1;
  return shares;
};

/** Product ids to show, best first; empty when no signal matches the catalogue. */
export const recommend = (
  index: CatalogIndex,
  o: { signals: Signal[]; exclude: Set<string>; sellable: Set<string>; limit: number; now: Date },
): string[] => {
  // Signals of one type are summed into a single query vector, so scoring a
  // product costs one dot product however long the history is.
  const byType = new Map<string, Interest>();
  for (const s of o.signals) {
    const hit = resolve(index, s);
    if (!hit) continue;
    const weight = weightOf(s, o.now);
    const interest = byType.get(hit.type) ?? { type: hit.type, weight: 0, query: new Map() };
    interest.weight += weight;
    addScaled(interest.query, hit.vector, weight);
    byType.set(hit.type, interest);
  }
  const interests = [...byType.values()].sort((a, b) => b.weight - a.weight);
  if (interests.length === 0) return [];

  const pool = index.entries.filter((e) => o.sellable.has(e.id) && !o.exclude.has(e.id));
  const picked: string[] = [];
  const shownNames = new Set<string>();
  const take = (candidates: Entry[], query: Vector, n: number) => {
    const ranked = candidates
      .map((e) => ({ e, score: (dot(query, e.vector) + SAME_TYPE_BONUS * (byType.get(e.type)?.weight ?? 0)) * e.popularity }))
      .sort((a, b) => b.score - a.score || b.e.numPurchases - a.e.numPurchases || (a.e.id < b.e.id ? -1 : 1));
    for (const { e } of ranked) {
      if (n <= 0) break;
      if (shownNames.has(e.name)) continue;
      shownNames.add(e.name);
      picked.push(e.id);
      n -= 1;
    }
  };

  for (const { interest, places } of shareOut(interests, o.limit)) {
    take(pool.filter((e) => e.type === interest.type), interest.query, places);
  }
  if (picked.length < o.limit) {
    const everything: Vector = new Map();
    for (const i of interests) addScaled(everything, i.query, 1);
    const used = new Set(picked);
    take(pool.filter((e) => !used.has(e.id)), everything, o.limit - picked.length);
  }
  // Another shop's copy of a product the user already opened is worth comparing
  // but is not news, so it goes last. It keeps its place: leaving copies out let
  // unrelated products in (share in the right sub-category 60% -> 41%).
  const knownNames = new Set(o.signals.flatMap((s) => index.byId.get(s.productId ?? "")?.name ?? []));
  const isCopy = (id: string) => knownNames.has(index.byId.get(id)!.name);
  return [...picked.filter((id) => !isCopy(id)), ...picked.filter(isCopy)];
};
