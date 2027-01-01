// Thuật toán rút kinh nghiệm + hỏi lý do + mượn kho lân cận. Khác nhau duy nhất: AI ĐỌC câu trả lời hay code đọc.
import type { Act, Decide } from "../../src/stuck-loop.js";
import type { Parcel } from "./loop-world.js";
import { actsOf, ask, hope, plan, type Use } from "./loop-ways.js";
import type { Answer, Sim2 } from "./more-world.js";
import { HUB, roadKm, routeOf } from "./sim.js";

export type Reading = { max: number | null; km: number | null; far: boolean; after: number | null; areas: string[]; never: boolean };
export type Reader = (xs: Answer[], use: Use) => Promise<(Reading | null)[]>;
const AREAS = ["Bắc", "Đông", "Nam", "Tây", "Gần kho"];

// ---------- CODE ĐỌC: bắt từ khoá ----------
const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
const WORDS: [string, number][] = [["mot", 1], ["hai", 2], ["ba", 3], ["bon", 4], ["nam", 5], ["sau", 6], ["bay", 7], ["tam", 8], ["chin", 9], ["muoi", 10]];
export const readByCode: Reader = async (xs) => xs.map(({ text }) => {
  let s = plain(text).replace(/nua tieng/g, "30 phut");
  for (const [w, n] of WORDS) s = s.replace(new RegExp(`\\b${w}(?= (don|kien|cai|goi|mon|cay|km|phut)\\b)`, "g"), String(n));
  const last = (re: RegExp) => { const m = [...s.matchAll(re)].at(-1); return m ? Number(m[1]) : null; };
  const max = last(/(\d+)\s*(?:don|kien|cai|goi|mon)\b/g), km = last(/(\d+)\s*(?:km|cay|cs)\b/g), after = last(/(\d+)\s*(?:p|ph|phut)\b/g);
  const areas = AREAS.filter((a) => new RegExp(`\\b(huong|khu|phia|ben|mien) ${plain(a)}\\b`).test(s));
  const far = km === null && /\bxa\b/.test(s);
  return { max, km, after, areas, far, never: max === null && km === null && after === null && areas.length === 0 && !far };
});
/** Đọc đúng tuyệt đối: chỉ để biết trần cao nhất có thể đạt. */
export const readTruth: Reader = async (xs) => xs.map(({ truth: w }) => ({ max: w.max ?? null, km: w.km ?? null, far: !!w.far, after: w.inMin ?? null, areas: w.areas ?? [], never: !!w.never }));

// ---------- AI ĐỌC ----------
const READ = `Shipper vừa từ chối một chuyến giao hàng và được hỏi vì sao. Đọc câu trả lời (có thể không dấu, viết tắt) rồi ghi lại điều kiện để họ chịu đi. Chỉ ghi điều họ nói, đừng đoán con số.
toi_da_kien: số kiện nhiều nhất họ chịu nhận thêm. toi_da_km: tổng số km nhiều nhất. che_xa: true nếu chê xa mà không nói số km. sau_phut: bao nhiêu phút nữa mới đi được hôm nay. khu: những khu họ chịu đi, chỉ khi họ giới hạn khu. khong_di: true nếu hôm nay không thể đi nữa. Không nói tới thì để null, false hoặc danh sách rỗng.
Trả lời JSON, một mục cho mỗi câu, đúng thứ tự.`;
const NUL = { type: ["integer", "null"] };
const READ_JSON = { type: "object", required: ["tra_loi"], properties: { tra_loi: { type: "array", items: { type: "object", required: ["toi_da_kien", "toi_da_km", "che_xa", "sau_phut", "khu", "khong_di"], properties: { toi_da_kien: NUL, toi_da_km: NUL, che_xa: { type: "boolean" }, sau_phut: NUL, khu: { type: "array", items: { type: "string", enum: AREAS } }, khong_di: { type: "boolean" } } } } } };
export const readByAI: Reader = async (xs, use) => {
  const a = await ask(use, READ, xs.map((x, i) => `${i + 1}. Được mời ${x.n} kiện, ${x.km} km, khu ${x.areas.join(", ")}. Trả lời: "${x.text}"`).join("\n"), READ_JSON);
  if (!Array.isArray(a?.tra_loi) || a.tra_loi.length !== xs.length) { use.bad++; return readByCode(xs, use); } // AI hỏng thì code đọc
  const num = (v: unknown) => (typeof v === "number" && v > 0 ? v : null);
  return a.tra_loi.map((r: any): Reading => ({ max: num(r.toi_da_kien), km: num(r.toi_da_km), far: r.che_xa === true, after: num(r.sau_phut), areas: Array.isArray(r.khu) ? r.khu : [], never: r.khong_di === true }));
};

export const sameReading = (r: Reading, x: Answer) => {
  const w = x.truth;
  return r.never === !!w.never && (w.never || (r.max === (w.max ?? null) && r.km === (w.km ?? null) && r.after === (w.inMin ?? null) && r.areas.join() === (w.areas ?? []).join() && (r.km !== null || r.far === !!w.far)));
};

// ---------- QUYẾT ĐỊNH ----------
type P = Sim2["people"][number];
export const byMore = (w: Sim2, use: Use, o: { reader?: Reader; borrow: boolean; seen?: { a: Answer; r: Reading | null }[] }): Decide => {
  const told = new Map<string, { a: Answer; r: Reading | null }>();
  const readyAt = (c: { a: Answer; r: Reading | null }) => c.a.t + (c.r?.after ?? 0);
  const noesSince = (p: P, t: number) => [...new Set(p.said.filter((s) => s.what === "no" && s.t > t).map((s) => s.t))].map((x) => p.said.filter((s) => s.t === x).length);
  /** Nhóm kiện lớn nhất vừa với điều kiện họ nói, gần nhau, ít km. */
  const fit = (p: P, rest: Parcel[]): Parcel[] => {
    const { a, r } = told.get(p.code)!;
    const noes = noesSince(p, a.t);
    if (!r || r.never || noes.length >= 2) return [];
    const max = Math.min(p.room, r.max ?? 99, noes.length ? Math.floor(noes[0] / 2) : 99);
    const km = r.km ?? (r.far ? a.km * 0.7 : 999);
    const ok = rest.filter((x) => w.mayAsk(p, x.id) && (r.areas.length === 0 || r.areas.includes(x.area)));
    let best: Parcel[] = [], bestKm = 0;
    for (const seed of ok) {
      const xs = [...ok].sort((x, y) => roadKm(seed.at, x.at) - roadKm(seed.at, y.at));
      const mine: Parcel[] = [];
      let k = 0;
      for (const x of xs) {
        if (mine.length >= max) break;
        const n = routeOf(HUB, [...mine, x].map(w.stop), w.courier(p), w.t * 60_000).km;
        if (n <= km) { mine.push(x); k = n; }
      }
      if (mine.length > best.length || (mine.length === best.length && k < bestKm)) { best = mine; bestKm = k; }
    }
    return best;
  };
  return async () => {
    const fresh = w.answers.filter((a) => !told.has(a.code));
    if (fresh.length > 0 && o.reader) (await o.reader(fresh, use)).forEach((r, i) => { told.set(fresh[i].code, { a: fresh[i], r }); o.seen?.push({ a: fresh[i], r }); });
    const p = plan(w, { learn: true, skip: [...told.keys()] });
    const acts = actsOf(p);
    const taken = new Set(p.invites.flatMap((i) => i.ids));
    let rest = w.waiting.filter((x) => !taken.has(x.id));
    const free = [...told.keys()].map((c) => w.person(c)!).filter((q) => q.onDuty && !w.pending(q) && q.busyUntil <= w.t && q.room > 0 && w.t >= readyAt(told.get(q.code)!));
    while (free.length > 0 && rest.length > 0) {
      const best = free.map((q) => ({ q, xs: fit(q, rest) })).sort((a, b) => b.xs.length - a.xs.length)[0];
      if (best.xs.length === 0) break;
      free.splice(free.indexOf(best.q), 1);
      acts.push({ kind: "invite", driver: best.q.code, ids: best.xs.map((x) => x.id) });
      rest = rest.filter((x) => !best.xs.includes(x));
    }
    if (rest.length === 0 || acts.some((a) => a.kind === "invite")) return { acts, waitMin: 10 };
    // Code hết cách với những kiện này: hỏi lý do trước, rồi mới mượn người.
    if (o.reader) for (const q of w.people) if (q.own && q.onDuty && !w.asked.has(q.code) && !w.pending(q) && q.said.some((s) => s.what === "no")) acts.push({ kind: "ask", driver: q.code });
    const asking = w.asks.length > 0 || acts.some((a) => a.kind === "ask");
    const later = (max: number) => [...told.values()].some((c) => c.r && !c.r.never && readyAt(c) > w.t && readyAt(c) - w.t <= max);
    const soon = later(30) || acts.some((a) => a.kind === "nudge") || w.offers.length > 0 || w.people.some((q) => q.own && q.kind === "shipper" && !told.get(q.code)?.r?.never && rest.some((x) => !w.saidNo(q, x.id)) &&
      ((!q.onDuty && q.nudgedAt !== null && w.t - q.nudgedAt < 20) || (q.onDuty && ((q.busyUntil > w.t && q.busyUntil - w.t <= 30) || (q.back && q.back.at > w.t && q.back.at - w.t <= 30) || q.said.some((s) => s.what === "silent" && w.t - s.t < 10)))));
    const urgent = rest.some((x) => x.due !== null && x.due - w.t < 60);
    if (o.borrow && w.borrows.length === 0 && (urgent || (!asking && !soon))) { const h = w.near.find((x) => !x.asked && x.idle > 0); if (h) acts.push({ kind: "borrow", hub: h.code } as Act); }
    return { acts, waitMin: 10, stop: acts.length === 0 && !asking && w.borrows.length === 0 && !later(999) && !hope(w) };
  };
};
