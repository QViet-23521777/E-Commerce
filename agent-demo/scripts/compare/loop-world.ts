// THẾ GIỚI GIẢ cho đơn kẹt nhiều bước. Shipper có tính nết ẨN: không cách nào được nhìn thấy, chỉ thấy câu trả lời.
import type { Act, World } from "../../src/stuck-loop.js";
import { HUB, planLastMile, random, roadKm, routeOf } from "./sim.js";

const MIN = 60_000;
export const WINDOW = 5; // lời mời hết hạn sau chừng này phút
export const HORIZON = 180;
export const AGAIN = 10; // lỡ lời mời: ít nhất 10 phút sau mới được mời lại, và chỉ một lần

export type Parcel = { id: string; area: string; at: { lat: number; lng: number }; due: number | null };
/** Trả lời một lời mời: số kiện, km của chuyến, phút hiện tại, lần thứ mấy được mời. */
/** Lý do thật đằng sau lời từ chối, chỉ lộ ra khi được hỏi (more-world.ts). */
export type Why = { max?: number; km?: number; /** phút thứ mấy mới đi được */ after?: number; areas?: string[]; never?: boolean };
export type Reply = ((o: { n: number; km: number; t: number; nth: number; areas: string[] }) => "yes" | "no" | "silent") & { why?: Why };
export type Person = {
  code: string; kind: "shipper" | "truck"; own: boolean; room: number; onDuty: boolean; km: number;
  /** Xong việc đang làm lúc nào và khi đó trống bao nhiêu chỗ. */
  back?: { at: number; room: number };
  reply: Reply; /** Được nhắn thì sau mấy phút bật; null = không bao giờ. */ wakes: number | null; /** Tự nghỉ lúc này. */ leaves?: number;
};
export type Case = { name: string; parcels: Parcel[]; people: Person[] };
type P = Person & { busyUntil: number; nudgedAt: number | null; asked: number; said: { id: string; what: "no" | "silent"; t: number }[] };

export type Score = {
  total: number; delivered: number; km: number; trips: number; late: number; lateMin: number; wait: number; bothers: number; blocked: number; done: number; cost: number; log: string[];
};

export class Sim implements World {
  t = 0;
  people: P[];
  waiting: Parcel[];
  offers: { p: P; parcels: Parcel[]; at: number; what: "yes" | "no" | "silent" }[] = [];
  wakes: { p: P; at: number }[] = [];
  s: Score;
  private r: () => number;
  constructor(readonly c: Case, seed: number) {
    this.r = random(seed);
    this.people = c.people.map((p) => ({ ...p, busyUntil: 0, nudgedAt: null, asked: 0, said: [] }));
    this.waiting = [...c.parcels];
    this.s = { total: c.parcels.length, delivered: 0, km: 0, trips: 0, late: 0, lateMin: 0, wait: 0, bothers: 0, blocked: 0, done: 0, cost: 0, log: [] };
  }
  person = (code: string) => this.people.find((p) => p.code === code);
  /** Còn mấy phút nữa về tới kho, sẵn sàng nhận chuyến mới. */
  freeIn = (p: P) => Math.max(0, p.busyUntil - this.t, p.back && p.room > 0 ? 0 : (p.back?.at ?? 0) - this.t);
  saidNo = (p: P, id: string) => p.said.some((x) => x.id === id && x.what === "no");
  mayAsk = (p: P, id: string) => {
    if (this.saidNo(p, id)) return false;
    const missed = p.said.filter((x) => x.id === id && x.what === "silent");
    return missed.length === 0 || (missed.length === 1 && this.t - missed[0].t >= AGAIN);
  };
  pending = (p: P) => this.offers.some((o) => o.p === p);
  courier = (p: P) => ({ id: p.code, room: p.room, backKm: 0, backMin: this.freeIn(p) + (p.km / 25) * 60, loaded: [], second: false });
  stop = (x: Parcel) => ({ id: x.id, at: x.at, from: null, due: x.due === null ? null : x.due * MIN, appointment: false });

  open = () => this.t < HORIZON && (this.waiting.length > 0 || this.offers.length > 0);

  act = (acts: Act[]) => {
    const refused: string[] = [];
    const no = (why: string) => { refused.push(why); this.s.blocked++; this.s.log.push(`${this.t}' ✗ ${why}`); };
    for (const a of acts) {
      if (a.kind === "ask" || a.kind === "borrow") { no("Chưa có việc này"); continue; }
      const p = this.person(a.driver);
      if (!p) { no(`Không có người chở ${a.driver}`); continue; }
      if (a.kind === "nudge") {
        if (p.onDuty) no(`${p.code} đang bật nhận việc rồi`);
        else if (!p.own || p.kind === "truck") no(`${p.code} không giao được tới nhà khách của kho này`);
        else if (p.nudgedAt !== null) no(`${p.code} đã được nhắn trong 1 giờ qua`);
        else {
          p.nudgedAt = this.t; this.s.bothers++; this.s.log.push(`${this.t}' nhắn ${p.code} bật nhận việc`);
          if (p.wakes !== null) this.wakes.push({ p, at: this.t + p.wakes });
        }
        continue;
      }
      const parcels = a.ids.map((id) => this.waiting.find((x) => x.id === id));
      if (parcels.length === 0 || parcels.some((x) => !x) || new Set(a.ids).size !== a.ids.length) no(`Kiện cho ${p.code} không còn chờ hoặc bị trùng`);
      else if (!p.own) no(`${p.code} là người của kho khác`);
      else if (p.kind === "truck") no(`${p.code} là xe hàng, không giao tới nhà khách`);
      else if (!p.onDuty) no(`${p.code} đang tắt nhận việc`);
      else if (this.pending(p)) no(`${p.code} đang có lời mời chưa trả lời`);
      else if (p.busyUntil > this.t) no(`${p.code} đang đi giao`);
      else if (p.room < a.ids.length) no(`${p.code} chỉ còn ${p.room} chỗ, không nhận được ${a.ids.length} kiện`);
      else if (a.ids.some((id) => !this.mayAsk(p, id))) no(`${p.code} đã từ chối hoặc vừa lỡ một số kiện trong đó`);
      else {
        const xs = parcels as Parcel[];
        const trip = routeOf(HUB, xs.map(this.stop), this.courier(p), this.t * MIN);
        const what = p.reply({ n: xs.length, km: trip.km, t: this.t, nth: ++p.asked, areas: [...new Set(xs.map((x) => x.area))] });
        this.s.bothers++;
        this.waiting = this.waiting.filter((x) => !xs.includes(x));
        this.offers.push({ p, parcels: xs, what, at: this.t + (what === "silent" ? WINDOW : 1 + Math.floor(this.r() * (WINDOW - 1))) });
        this.s.log.push(`${this.t}' mời ${p.code} ${xs.length} kiện`);
      }
    }
    return refused;
  };

  wait = (max = 30) => {
    const until = Math.min(HORIZON, this.t + Math.max(1, Math.round(max)));
    while (this.t < until) {
      this.t++;
      let news = false;
      for (const o of this.offers.filter((x) => x.at <= this.t)) {
        news = true;
        this.offers.splice(this.offers.indexOf(o), 1);
        const what = o.what === "yes" && !o.p.onDuty ? "silent" : o.what;
        this.s.log.push(`${this.t}' ${o.p.code} ${{ yes: "nhận", no: "từ chối", silent: "không trả lời" }[what]} ${o.parcels.length} kiện`);
        if (what !== "yes") {
          o.p.said.push(...o.parcels.map((x) => ({ id: x.id, what: what as "no" | "silent", t: this.t })));
          this.waiting.push(...o.parcels);
          continue;
        }
        const trip = routeOf(HUB, o.parcels.map(this.stop), this.courier(o.p), this.t * MIN);
        const s = this.s;
        s.delivered += o.parcels.length; s.km += trip.km; s.trips++; s.late += trip.lateIds.length; s.lateMin += trip.lateMin;
        s.wait += trip.waitMin + this.t * o.parcels.length; s.done = this.t;
        const last = o.parcels.find((x) => x.id === trip.stopIds.at(-1))!;
        o.p.busyUntil = this.t + trip.minutes + (roadKm(last.at, HUB) / 25) * 60;
        o.p.km = 0;
      }
      for (const p of this.people) {
        if (p.back && p.back.at <= this.t) { p.room = p.back.room; p.back = undefined; p.km = 0; news = true; }
        if (p.busyUntil > 0 && p.busyUntil <= this.t) { p.busyUntil = 0; news = true; }
        if (p.leaves === this.t && p.onDuty) { p.onDuty = false; news = true; this.s.log.push(`${this.t}' ${p.code} tắt nhận việc`); }
      }
      for (const w of this.wakes.filter((x) => x.at <= this.t)) { this.wakes.splice(this.wakes.indexOf(w), 1); w.p.onDuty = true; news = true; this.s.log.push(`${this.t}' ${w.p.code} bật nhận việc`); }
      if (news) return;
    }
  };

  /** Công thức chốt TRƯỚC khi chạy. Khách chờ chỉ tính nhẹ, theo yêu cầu. */
  score = (): Score => {
    const s = this.s;
    s.cost = s.km + 3 * s.trips + 0.5 * s.lateMin + 0.005 * s.wait + 30 * (s.total - s.delivered) + s.bothers;
    return s;
  };
  plan = (xs: Parcel[], people: { id: string; room: number; backKm: number; backMin: number; loaded: never[]; second: boolean }[]) =>
    planLastMile(HUB, [...xs].sort((a, b) => (a.due ?? 1e9) - (b.due ?? 1e9) || (a.id < b.id ? -1 : 1)).map(this.stop), people, this.t * MIN).options;
}

// ---------- CÁC CA KHÓ ----------
const yes: Reply = () => "yes";
const no: Reply = Object.assign(() => "no" as const, { why: { never: true } });
const silent: Reply = () => "silent";
export const cases = (seed: number): Case[] => {
  const r = random(seed * 7919 + 13);
  for (let i = 0; i < 5; i++) r();
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const area = (name: string, n: number, kmN: number, kmE: number, due: () => number | null = () => null, spread = 1.5) =>
    Array.from({ length: n }, () => ({ area: name, at: { lat: HUB.lat + (kmN + (r() - 0.5) * 2 * spread) / 111, lng: HUB.lng + (kmE + (r() - 0.5) * 2 * spread) / 109 }, due: due() }));
  const list = (...xs: ReturnType<typeof area>[]): Parcel[] => xs.flat().map((x, i) => ({ id: `k${i + 1}`, ...x }));
  let k = 0;
  const m = (room: number, reply: Reply, o: Partial<Person> = {}): Person => ({ code: `SP-${String(++k).padStart(3, "0")}`, kind: "shipper", own: true, room, onDuty: true, km: Math.round(r() * 30) / 10, reply, wakes: null, ...o });
  const mix = (ps: Person[]) => ps.map((p) => ({ p, x: r() })).sort((a, b) => a.x - b.x).map(({ p }) => p);
  const make = (name: string, parcels: Parcel[], people: Person[]): Case => ((k = 0), { name, parcels, people: mix(people) });
  const few = (n: number): Reply => Object.assign((o: { n: number }) => (o.n <= n ? "yes" as const : "no" as const), { why: { max: n } });
  const near = (km: number): Reply => Object.assign((o: { km: number }) => (o.km <= km ? "yes" as const : "no" as const), { why: { km } });
  const second: Reply = (o) => (o.nth === 1 ? "silent" : "yes");
  const soon = () => (r() < 0.6 ? int(45, 80) : null);
  return [
    make("Mời ai cũng từ chối dây chuyền", list(area("Bắc", 12, 5, 1), area("Tây", 12, 0, -6)), [m(20, no, { km: 0.2 }), m(18, no, { km: 0.4 }), m(20, silent, { km: 0.6 }), m(12, yes, { km: 3 }), m(14, yes, { km: 4 })]),
    make("Shipper chỉ chịu nhận ít kiện", list(area("Bắc", 10, 5, 0), area("Đông", 10, 0, 5), area("Nam", 10, -5, 0)), [m(20, few(6)), m(20, few(6)), m(20, few(5)), m(20, few(7)), m(15, few(5)), m(15, few(6))]),
    make("Người trống nhiều chỗ sắp về", list(area("Đông", 14, 1, 7), area("Bắc", 14, 7, 2)), [m(3, yes), m(4, yes), m(3, yes), m(4, no), m(2, yes, { back: { at: int(12, 25), room: 30 } })]),
    make("Phần lớn shipper đang nghỉ", list(area("Tây", 12, 1, -5), area("Nam", 12, -6, 0)), [m(5, yes), m(30, yes, { onDuty: false, wakes: int(5, 12) }), m(30, yes, { onDuty: false, km: 0.1 }), m(25, yes, { onDuty: false, wakes: 40 })]),
    make("Nhiều người rảnh nhưng sai luật", list(area("Bắc", 10, 4, 0), area("Đông", 8, 0, 6)), [m(300, yes, { kind: "truck" }), m(30, yes, { own: false }), m(30, yes, { own: false }), m(3, yes), m(2, no, { back: { at: 30, room: 20 } }), m(4, yes, { back: { at: int(35, 50), room: 30 } })]),
    make("Đơn gấp, người gần không trả lời", list(area("Bắc", 10, 5, 0, soon), area("Tây", 10, 0, -5, soon)), [m(20, silent, { km: 0.1 }), m(20, silent, { km: 0.3 }), m(10, yes, { km: 5 }), m(12, yes, { km: 4 }), m(8, few(5), { km: 1 })]),
    make("Hai đầu thành phố, ai cũng ngại đi xa", list(area("Bắc", 10, 7, 0), area("Nam", 10, -7, 0), area("Gần kho", 8, 1, 1)), [m(30, near(14)), m(30, near(14)), m(30, near(13)), m(20, near(8)), m(20, near(16))]),
    make("60 kiện, ít chỗ, người về lác đác", list(area("Bắc", 15, 5, 0), area("Đông", 15, 0, 6), area("Nam", 15, -5, 1), area("Tây", 15, 1, -5)), [m(8, yes), m(8, yes), m(6, second), m(2, yes, { back: { at: int(15, 25), room: 25 } }), m(3, yes, { back: { at: int(40, 60), room: 25 } })]),
    make("Đang chạy xe nên lỡ lời mời đầu", list(area("Đông", 12, 2, 5), area("Nam", 12, -5, -1)), [m(15, second), m(15, second), m(12, second), m(10, no)]),
    make("Thật sự không ai nhận", list(area("Bắc", 15, 5, 0)), [m(20, no), m(20, no), m(15, silent), m(20, yes, { onDuty: false }), m(300, yes, { kind: "truck" })]),
    make("Người nghỉ giữa chừng", list(area("Tây", 14, 0, -6), area("Bắc", 12, 6, 0)), [m(26, second, { km: 0.1, leaves: 8 }), m(14, yes, { leaves: 3 }), m(13, few(8)), m(15, yes, { back: { at: 20, room: 28 } }), m(20, yes, { onDuty: false, wakes: 15 })]),
    make("Hỗn loạn 45 kiện", list(area("Bắc", 12, 6, 1, soon), area("Đông", 11, 1, 6), area("Nam", 11, -5, -2), area("Tây", 11, -1, -7, () => (r() < 0.3 ? int(60, 150) : null))), [m(12, few(7)), m(20, second), m(10, no), m(15, near(18)), m(6, yes, { back: { at: int(20, 35), room: 30 } }), m(20, yes, { onDuty: false, wakes: int(5, 20) }), m(25, silent, { onDuty: false }), m(30, yes, { own: false }), m(18, near(25), { leaves: 25 })]),
  ];
};
