// How good are the recommendations? Simulates buyers with known tastes through
// the real pipeline and scores what comes back.
//   node be-e.commerce/scripts/reco-eval/quality.mjs [users=60] [seed=1]
//
// Taste = 1-2 DummyJSON sub-categories (smartphones, womens-shoes, ...). The
// services only know the 5 broad types, so the sub-category is an independent
// answer key: a recommendation is RELEVANT when it is in the buyer's taste.
import { INVENTORY, fe, loadCatalog, purchase, signIn, startStack, stopStack, view } from "./stack.mjs";

const USERS = Number(process.argv[2] ?? 60);
const K = 12; // what the home page asks for
let seed = Number(process.argv[3] ?? 1);
const rnd = () => { // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (a) => a[Math.floor(rnd() * a.length)];
const sample = (a, n) => a.map((x) => [rnd(), x]).sort((x, y) => x[0] - y[0]).slice(0, n).map((x) => x[1]);
const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);

const words = (p) => new Set(`${p.name} ${p.description}`.toLowerCase().match(/[a-z]{4,}/g) ?? []);

/** Yardstick, not production code: what the same history allows when products
 *  are compared by their own text and price instead of by broad type only. */
const contentBased = (catalog, history, all = catalog) => {
  const df = new Map();
  for (const p of all) for (const w of p.words) df.set(w, (df.get(w) ?? 0) + 1);
  const idf = (w) => Math.log(all.length / df.get(w));
  const norm = (p) => (p.norm ??= Math.sqrt([...p.words].reduce((s, w) => s + idf(w) ** 2, 0)) || 1);
  const sim = (a, b) => {
    let dot = 0;
    for (const w of a.words) if (b.words.has(w)) dot += idf(w) ** 2;
    return dot / (norm(a) * norm(b)) + (a.type === b.type ? 0.1 : 0);
  };
  const seen = new Set(history.map((e) => e.p.id));
  const scored = catalog.filter((p) => !seen.has(p.id))
    .map((p) => ({ p, s: history.reduce((s, e) => s + e.weight * sim(p, e.p), 0) * (1 + p.sold / 50000) }))
    .sort((a, b) => b.s - a.s);
  const names = new Set(), out = []; // the catalogue repeats names; show each once
  for (const { p } of scored) {
    if (names.has(p.name)) continue;
    names.add(p.name);
    if (out.push(p) === K) break;
  }
  return out;
};

/** Prototype of docs/superpowers/specs/2026-12-15-recommendation-api-design.md:
 *  content similarity, but each broad type gets places in proportion to how
 *  much of the history it has, so one interest cannot take the whole rail. */
const withQuota = (catalog, history) => {
  const total = history.reduce((s, e) => s + e.weight, 0);
  const share = new Map();
  for (const e of history) share.set(e.p.type, (share.get(e.p.type) ?? 0) + e.weight / total);
  const kept = [...share].filter(([, x]) => x >= 0.1).sort((a, b) => b[1] - a[1]);
  const sum = kept.reduce((s, [, x]) => s + x, 0);
  const slots = kept.map(([type, x]) => ({ type, n: Math.floor((K * x) / sum), rest: ((K * x) / sum) % 1 }));
  for (const q of [...slots].sort((a, b) => b.rest - a.rest).slice(0, K - slots.reduce((s, q) => s + q.n, 0))) q.n++;
  return slots.flatMap((q) => contentBased(catalog.filter((p) => p.type === q.type), history.filter((e) => e.p.type === q.type), catalog).slice(0, q.n));
};

const main = async () => {
  await startStack();
  const catalog = loadCatalog();
  const unlabeled = catalog.filter((p) => !p.sub).length;
  if (unlabeled) throw new Error(`${unlabeled} products have no ground-truth label`);
  for (const p of catalog) p.words = words(p);
  const byId = new Map(catalog.map((p) => [p.id, p]));
  const subs = [...new Set(catalog.map((p) => p.sub))];
  const bestSellers = [...catalog].sort((a, b) => b.sold - a.sold).slice(0, K);

  const systems = { "Trang chủ (Recommended for You)": [], "Engine inventory-service": [], "Bán chạy toàn sàn": [], "Ngẫu nhiên": [], "Mốc so sánh: theo nội dung": [], "Bản thiết kế: nội dung + chia chỗ": [] };
  let ms = 0;
  for (let u = 0; u < USERS; u++) {
    const userId = `sim-${u}`;
    const taste = sample(subs, 1 + (u % 2));
    const liked = catalog.filter((p) => taste.includes(p.sub));
    // 12 views (15% off-taste noise), then 2 purchases among the liked views.
    const views = Array.from({ length: 12 }, () => pick(rnd() < 0.15 ? catalog : liked));
    const buys = sample([...new Set(views.filter((p) => taste.includes(p.sub)))], 2);
    signIn(userId);
    for (const p of views) await view(p.id);
    await purchase(userId, ...buys.map((p) => p.id));
    const history = [...views.map((p) => ({ p, weight: 1 })), ...buys.map((p) => ({ p, weight: 3 }))];

    const home = (await fe.fetchRecommendedForYou(userId, K)).map((r) => byId.get(r.id));
    // Best case for this engine: the whole history in one batch (live it only
    // ever sees the events of the latest flush).
    const engine = await fetch(`${INVENTORY}/api/products/recommend/${userId}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId, events: [...views.map((p) => ({ activity: "view", productId: p.id })), ...buys.map((p) => ({ activity: "buy", productId: p.id }))] }),
    }).then((r) => r.json());
    const lists = [home, engine.items.slice(0, K).map((r) => byId.get(r._id)), bestSellers, sample(catalog, K), contentBased(catalog, history)];
    const t0 = performance.now();
    lists.push(withQuota(catalog, history));
    ms += performance.now() - t0;
    const types = new Set(liked.map((p) => p.type));
    const viewed = new Set(views.map((p) => p.id)), bought = new Set(buys.map((p) => p.id));
    Object.values(systems).forEach((rows, i) => {
      const list = lists[i];
      rows.push({
        list: new Set(list.map((p) => p.id)), taste: taste.join("+"),
        precision: list.filter((p) => taste.includes(p.sub)).length / K,
        type: list.filter((p) => types.has(p.type)).length / K,
        hit: Number(list.some((p) => taste.includes(p.sub))),
        viewed: list.filter((p) => viewed.has(p.id)).length / K,
        bought: list.filter((p) => bought.has(p.id)).length,
      });
    });
  }

  console.log(`Bản thiết kế: ${(ms / USERS).toFixed(1)} ms tính toán mỗi người dùng`);
  const pct = (x) => `${(100 * x).toFixed(0)}%`;
  console.log(`\n${USERS} người dùng giả lập, ${catalog.length} sản phẩm, ${subs.length} nhóm con, top ${K}\n`);
  console.table(Object.fromEntries(Object.entries(systems).map(([name, rows]) => {
    const overlap = [];
    for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
      if (rows[i].taste === rows[j].taste) continue;
      const same = [...rows[i].list].filter((id) => rows[j].list.has(id)).length;
      overlap.push(same / (new Set([...rows[i].list, ...rows[j].list]).size || 1));
    }
    return [name, {
      "Đúng nhóm con": pct(mean(rows.map((r) => r.precision))),
      "Đúng loại lớn": pct(mean(rows.map((r) => r.type))),
      "User có >=1 món đúng": pct(mean(rows.map((r) => r.hit))),
      "Trùng giữa user khác gu": pct(mean(overlap)),
      "SP từng được gợi ý": `${new Set(rows.flatMap((r) => [...r.list])).size}/${catalog.length}`,
      "Đã xem rồi": pct(mean(rows.map((r) => r.viewed))),
      "Đã mua (tổng)": rows.reduce((s, r) => s + r.bought, 0),
    }];
  })));
};

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(stopStack);
