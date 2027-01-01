// Thế giới giả: từ chối thì BẤM NÚT lý do (có lúc bấm không đúng), mượn THẲNG shipper kho khác, không hỏi kho.
// Luật kiểm tra và cách chia là code thật của máy chủ: dispatch/refusals.ts.
import { chooseNext, readText, type NextJob, type NextKind } from "../../src/next-graph.js";
import type { Act, Decide } from "../../src/stuck-loop.js";
import { actsOf, hope, plan, type Use } from "./loop-ways.js";
import { HORIZON, Sim, cases, type Case, type Parcel, type Person, type Reply, type Why as Why0 } from "./loop-world.js";
import { moreCases } from "./more-world.js";
import { HUB, random } from "./sim.js";
const server = process.env.TRACKING_SRC ?? "D:/DA2/E-Commerce/be-e.commerce/services/trackingServices/src";
const m = (await import(process.env.REFUSALS === "new" ? `file:///${server}/dispatch/refusals.ts` : "./refusals-frozen.ts")) as typeof import("../../../E-Commerce/be-e.commerce/services/trackingServices/src/dispatch/refusals");
const { checkReason, factsOf, fitLoads, limitOf } = (m as any).default ?? m as typeof m;
type Refusal = Parameters<typeof checkReason>[0];
type Facts = ReturnType<typeof factsOf>;
type Why = Why0 & { /** Không chịu một chuyến đi nhiều hướng. */ oneWay?: boolean };

export type Said = { code: string; t: number; r: Refusal | null; text: string | null; facts: Facts; usual: number | null; read: boolean };
type Near = { code: string; km: number; person: Person; asked: boolean };
const CODE: Record<string, "N" | "E" | "S" | "W"> = { Bắc: "N", Đông: "E", Nam: "S", Tây: "W" };
const MAX_NO = 3;
const MIN = 60_000;
const TEXT = {
  many: (n: number) => [`12 đơn thì chịu, chừng ${n} thôi`, `trên ${n} đơn là mình k nhận nha`, `cốp còn chỗ cho đúng ${n} thùng nữa`, `dua it lai con ${n} don thi di`],
  far: ["tiền xăng không bõ, có mấy đơn quanh quanh thì nhắn", "ôi tận đó thì về tới nhà tối mịt"],
  later: (n: number) => [`vá xe xíu, chừng ${n} phút nữa`, `dang an com, ${n}p nua nha`],
  direction: (a: string) => [`mình đang muốn đi ${a}, mấy bên khác cho người khác nha`, `bên khác kẹt xe lắm, cho mình bên ${a} đi`],
  off: ["giờ có trả gấp đôi cũng không đi, mệt xỉu", "ba mình nhập viện rồi, xin lỗi nha"],
};

export class Sim3 extends Sim {
  said: Said[] = [];
  near: Near[];
  lent = 0;
  borrowKm = 0;
  constructor(c: Case, seed: number, buttons: boolean) {
    super(c, seed);
    const r = random(seed * 41 + c.name.length * 11 + 7), talk = random(seed * 23 + 9);
    for (let i = 0; i < 5; i++) { r(); talk(); }
    // Mỗi kho lân cận: 65% có shipper rảnh và không thiếu người. Người đó cũng có thể từ chối.
    this.near = [1, 2, 3].flatMap((i): Near[] => {
      const km = Math.round((3 + r() * 10) * 10) / 10, room = 14 + Math.floor(r() * 12), x = r(), free = r() < 0.65;
      const why: Why = x < 0.6 ? {} : x < 0.8 ? { max: 6 } : { never: true };
      return free ? [{ code: `MUON-${i}`, km, asked: false, person: { code: `MUON-${i}`, kind: "shipper", own: true, room, onDuty: true, km, reply: fits(why), wakes: null } }] : [];
    }).sort((a, b) => a.km - b.km);
    if (!buttons) return;
    // Đã nói lý do thì được mời lại chuyến khác hợp hơn; từ chối đủ 3 lần thì thôi hẳn.
    const noes = (p: Sim["people"][number]) => new Set(p.said.filter((s) => s.what === "no").map((s) => s.t)).size;
    this.saidNo = (p, id) => (this.said.some((s) => s.code === p.code && s.r && s.r.reason !== "other") ? noes(p) >= MAX_NO : p.said.some((s) => s.id === id && s.what === "no"));
    const act = this.act, wait = this.wait;
    this.act = (acts) => act(acts.flatMap((a): Act[] => {
      if (a.kind !== "borrow") return [a];
      const h = this.near.find((x) => x.code === a.hub && !x.asked);
      if (!h) { this.s.blocked++; return []; }
      h.asked = true;
      this.people.push({ ...h.person, busyUntil: 0, nudgedAt: null, asked: 0, said: [] });
      this.s.log.push(`${this.t}' được mời thêm ${h.code}, cách ${h.km} km`);
      return [];
    }));
    const paid = new Set<string>();
    this.wait = (max = 30) => {
      const until = Math.min(HORIZON, this.t + Math.max(1, Math.round(max)));
      while (this.t < until) {
        const before = this.s.log.length, moving = this.people.map((p) => `${p.busyUntil > 0}${!!p.back}${p.onDuty}`).join();
        wait(1);
        for (const h of this.near) if (h.asked && !paid.has(h.code) && this.person(h.code)!.busyUntil > 0) { paid.add(h.code); this.lent++; this.s.km += 2 * h.km; this.borrowKm += 2 * h.km; }
        for (const p of this.people) {
          const last = p.said.at(-1);
          if (last?.what !== "no" || this.said.some((s) => s.code === p.code && s.t === last.t)) continue;
          const xs = p.said.filter((x) => x.t === last.t && x.what === "no").map((x) => this.c.parcels.find((y) => y.id === x.id)!);
          const facts = factsOf(HUB, xs.map(this.stop), this.t * MIN);
          const why = (p.reply.why ?? {}) as Why;
          let b = press(why, xs, this.t, talk);
          let text: string | null = null;
          const x = talk();
          if (x < 0.1) b = null; // không nói lý do
          else if (b && x < 0.25) {
            const list = b.reason === "many" ? TEXT.many(b.value!) : b.reason === "later" ? TEXT.later(b.value!) : b.reason === "direction" ? TEXT.direction(why.areas![0]) : TEXT[b.reason as "far" | "off"];
            text = list[Math.floor(talk() * list.length)];
            b = { reason: "other", value: null, area: null, at: this.t * MIN };
          }
          const usual = why.never || talk() < 0.2 ? null : Math.max(2, Math.round((why.max ?? 12) * (0.9 + talk() * 0.3)));
          this.said.push({ code: p.code, t: last.t, r: b, text, facts, usual, read: false });
          this.s.log.push(`${this.t}' ${p.code} ${text ? `gõ "${text}"` : b ? `bấm ${b.reason}${b.value ? ` ${b.value}` : ""}${b.area ? ` ${b.area}` : ""}` : "không nói lý do"}`);
        }
        if (this.s.log.length !== before || moving !== this.people.map((p) => `${p.busyUntil > 0}${!!p.back}${p.onDuty}`).join()) return;
      }
    };
  }
}

/** Nút họ bấm. Người không chịu đi nhiều hướng thường bấm "nhiều quá", vì không có nút nào tên như vậy. */
const press = (w: Why, xs: Parcel[], t: number, r: () => number): Refusal | null => {
  const at = t * MIN, n = xs.length, mk = (reason: Refusal["reason"], value: number | null = null, area: Refusal["area"] = null): Refusal => ({ reason, value, area, at });
  if (w.never) return mk("off");
  if (w.after !== undefined && w.after > t) { const d = w.after - t; return mk("later", d <= 15 ? 15 : d <= 30 ? 30 : 60); }
  if (w.areas && xs.some((x) => x.area !== "Gần kho" && !w.areas!.includes(x.area))) return mk("direction", null, CODE[w.areas[0]]);
  if (w.oneWay && new Set(xs.map((x) => x.area).filter((a) => a !== "Gần kho")).size > 1) return r() < 0.6 && n > 1 ? mk("many", Math.ceil(n / 2)) : mk("far");
  if (w.max !== undefined && n > w.max) return mk("many", w.max);
  if (w.km !== undefined) return mk("far");
  return null;
};
const fits = (why: Why): Reply => Object.assign((o: { n: number; km: number; t: number; areas: string[] }) => {
  const ways = o.areas.filter((a) => a !== "Gần kho");
  return !why.never && o.n <= (why.max ?? 99) && o.km <= (why.km ?? 999) && o.t >= (why.after ?? 0) && (!why.areas || ways.every((a) => why.areas!.includes(a))) && (!why.oneWay || ways.length < 2) ? "yes" as const : "no" as const;
}, { why });

/** Đơn không nhiều nhưng rải nhiều hướng. */
const spreadCases = (seed: number): Case[] => {
  const r = random(seed * 5003 + 17);
  for (let i = 0; i < 5; i++) r();
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const at: Record<string, [number, number]> = { Bắc: [5, 0], Đông: [0, 5], Nam: [-5, 0], Tây: [0, -5], "Gần kho": [0.5, 0.5] };
  const area = (name: string, n: number, due: () => number | null = () => null) => Array.from({ length: n }, () => ({ area: name, due: due(), at: { lat: HUB.lat + (at[name][0] + (r() - 0.5) * (name === "Gần kho" ? 0.6 : 2.4)) / 111, lng: HUB.lng + (at[name][1] + (r() - 0.5) * (name === "Gần kho" ? 0.6 : 2.4)) / 109 } }));
  const list = (...xs: ReturnType<typeof area>[]): Parcel[] => xs.flat().map((x, i) => ({ id: `k${i + 1}`, ...x }));
  const team = (...ps: [number, Why, Partial<Person>?][]): Person[] => ps.map(([room, why, o], i) => ({ code: `SP-${String(i + 1).padStart(3, "0")}`, kind: "shipper", own: true, room, onDuty: true, km: Math.round(r() * 30) / 10, reply: fits(why), wakes: null, ...o }));
  return [
    { name: "8 đơn rải ba hướng, kêu nhiều", parcels: list(area("Bắc", 3), area("Đông", 3), area("Nam", 2)), people: team([20, { oneWay: true }], [4, { oneWay: true }, { back: { at: int(25, 45), room: 20 } }]) },
    { name: "Rải bốn hướng, có người ít thật", parcels: list(area("Bắc", int(5, 8)), area("Đông", int(5, 8)), area("Nam", int(4, 7)), area("Tây", int(4, 7))), people: team([25, { oneWay: true }], [25, { oneWay: true }], [6, { max: int(3, 5) }]) },
    { name: "Một hướng nhưng nhiều thật", parcels: list(area("Tây", int(16, 22)), area("Gần kho", 4)), people: team([25, { max: int(5, 7) }], [25, { max: int(4, 6) }], [25, { max: int(6, 9) }], [25, { after: int(20, 40) }]) },
    { name: "Rải nhiều hướng và gấp", parcels: list(area("Bắc", 5, () => (r() < 0.5 ? int(60, 100) : null)), area("Nam", 5), area("Đông", 4, () => (r() < 0.4 ? int(70, 110) : null))), people: team([20, { oneWay: true }], [20, { oneWay: true, after: int(15, 25) }]) },
  ];
};
export const reasonCases = (seed: number) => [...cases(seed).map((c) => ({ ...c, set: "cũ" })), ...moreCases(seed).map((c) => ({ ...c, set: "ai cũng từ chối" })), ...spreadCases(seed).map((c) => ({ ...c, set: "đơn tản" }))];

// ---------- QUYẾT ĐỊNH ----------
export type How = "tin" | "kiem" | "ai" | "chu"; // chu: AI chỉ đọc chữ, code chọn
export const byReason = (w: Sim3, use: Use & { reads: number; readOk: number; picks: string[] }, how: How, model: string, turn: () => Promise<void>): Decide => async () => {
  const call = async <T>(f: () => Promise<T>) => { await turn(); use.calls++; const t = Date.now(); try { return await f(); } finally { use.ms += Date.now() - t; } };
  if (how === "ai" || how === "chu") for (const s of w.said) if (s.text && !s.read) {
    s.read = true; use.reads++;
    const r = await call(() => readText(s.text!, s.facts.count, { models: [model], budgetMs: 60_000 }));
    if (r) { s.r = { ...r, at: s.t * MIN }; use.readOk++; } else use.failed++;
  }
  const latest = new Map(w.said.filter((s) => s.r && s.r.reason !== "other").map((s) => [s.code, s]));
  const p = plan(w, { skip: [...latest.keys()] });
  const acts = actsOf(p), taken = new Set(p.invites.flatMap((i) => i.ids));
  const rest = w.waiting.filter((x) => !taken.has(x.id));
  if (rest.length === 0 || acts.some((a) => a.kind === "invite")) return { acts, waitMin: 10 };
  const now = w.t * MIN;
  // "tin": bấm gì tin nấy, không kiểm tra.
  const verdictOf = (s: Said) => (how === "tin" ? "confirmed" as const : checkReason(s.r!, s.facts, s.usual, w.person(s.code)!.room));
  const people = [...latest.values()].flatMap((s) => {
    const q = w.person(s.code)!;
    return q.onDuty && !w.pending(q) && q.busyUntil <= w.t && q.room > 0 && rest.some((x) => w.mayAsk(q, x.id)) ? [{ id: q.code, courier: w.courier(q), limit: limitOf(s.r!, s.facts, verdictOf(s)) }] : [];
  });
  const stops = rest.map(w.stop), facts = factsOf(HUB, stops, now);
  const verdicts = [...latest.values()].map((s) => ({ s, v: verdictOf(s) }));
  const cut = (k: "areas" | "smaller") => fitLoads(HUB, stops, people, k, now);
  const areas = cut("areas"), smaller = cut("smaller");
  const fromTimes = [...latest.values()].map((s) => limitOf(s.r!, s.facts, "confirmed").from ?? 0).filter((f) => f > now).map((f) => Math.ceil((f - now) / MIN));
  const backs = w.people.filter((q) => q.onDuty && (latest.get(q.code)?.r?.reason !== "off")).flatMap((q) => [q.busyUntil - w.t, (q.back?.at ?? 0) - w.t]).filter((x) => x > 0);
  const next = Math.min(Infinity, ...fromTimes, ...backs);
  const lenders = w.near.filter((h) => !h.asked);
  const due = Math.min(Infinity, ...rest.map((x) => (x.due ?? Infinity) - w.t));
  const opts: { kind: NextKind; fit?: ReturnType<typeof cut> }[] = [];
  const spreadFirst = how !== "tin" && verdicts.some((x) => x.v === "spread") && facts.spread;
  for (const [kind, fit] of spreadFirst ? [["areas", areas], ["smaller", smaller]] as const : [["smaller", smaller], ["areas", areas]] as const) if (fit.loads.length && (how !== "tin" || kind === "smaller")) opts.push({ kind, fit });
  const wait = next < Infinity ? { kind: "wait" as const } : null;
  if (wait && next <= 30 && due > next + 45) opts.push(wait);
  if (lenders.length) opts.push({ kind: "borrow" });
  if (wait && !opts.includes(wait) && next <= 60) opts.push(wait);
  const nothing = { acts, waitMin: 10, stop: acts.length === 0 && !wait && !hope(w) };
  if (opts.length === 0 || w.offers.length > 0 && !opts[0].fit) return nothing;
  const sum = (ls: { km: number }[]) => Math.round(ls.reduce((n, l) => n + l.km, 0));
  const job: NextJob = {
    dispatchId: "", hubId: "", count: facts.count, km: Math.round(facts.km), spread: facts.spread, areas: facts.areas, unread: [],
    refusals: verdicts.map(({ s, v }) => ({ driverCode: s.code, reason: s.r!.reason, value: s.r!.value, area: s.r!.area, verdict: v, usual: s.usual })),
    options: opts.map((o) => ({ kind: o.kind, loads: o.fit?.loads.map((l) => ({ driverCode: l.driverId, count: l.stops.length, km: Math.round(l.km) })) ?? [], left: o.fit?.left.length ?? 0, km: sum(o.fit?.loads ?? []), waitMin: o.kind === "wait" ? next : null, lenders: lenders.length })),
  };
  let pick = opts[0];
  if (how === "ai" && opts.length > 1) {
    use.asked++;
    const c = await call(() => chooseNext(job, { models: [model], budgetMs: 60_000 }));
    if (!c.fromAI) use.failed++;
    pick = opts.find((o) => o.kind === c.kind)!;
    if (pick !== opts[0]) use.differs++;
    use.picks.push(`${job.options.map((o) => o.kind).join("/")}→${c.kind}`);
    w.s.log.push(`${w.t}' AI chọn ${c.kind} (code sẽ chọn ${opts[0].kind}): ${c.reason ?? ""}`);
  } else w.s.log.push(`${w.t}' chọn ${pick.kind}`);
  if (pick.fit) return { acts: [...acts, ...pick.fit.loads.map((l): Act => ({ kind: "invite", driver: l.driverId, ids: l.stops.map((s) => s.id) }))], waitMin: 10 };
  if (pick.kind === "borrow") return { acts: [...acts, { kind: "borrow", hub: lenders[0].code }], waitMin: 1 };
  return { acts, waitMin: Math.max(1, next) };
};

