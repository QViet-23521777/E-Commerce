// Thế giới giả có thêm hai việc: HỎI vì sao shipper từ chối, và MƯỢN người của kho lân cận (kho đó có thể không cho).
import type { Act } from "../../src/stuck-loop.js";
import { HORIZON, Sim, cases, type Case, type Parcel, type Person, type Reply, type Why } from "./loop-world.js";
import { HUB, random, routeOf } from "./sim.js";

export type Answer = { code: string; text: string; t: number; n: number; km: number; areas: string[]; truth: Why & { far?: boolean; inMin?: number } };
/** idle: số người đang rảnh, máy chủ biết. lend: kho đó có đồng ý không, ẨN tới khi hỏi. */
type Near = { code: string; km: number; idle: number; lend: boolean; person: Person; asked: boolean };

const NUM = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín", "mười"];
const word = (n: number) => NUM[n] ?? String(n);
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");
/** Hai bộ câu: "thu" để viết và sửa code, "cham" chỉ mở ra khi chấm. */
const SAY = {
  thu: {
    max: (n: number) => [`nhiều quá, ${n} đơn thì được`, `mình chỉ chở được ${word(n)} kiện thôi`, `xe nhỏ, tối đa ${n} đơn nha`, plain(`nhiều quá anh ơi, ${n} đơn thôi`)],
    km: (k: number) => [`xa quá, chạy tầm ${k} km thôi`, `mình chỉ đi trong ${k} cây số`],
    far: ["xa quá anh ơi", "đường xa lắm, có đơn gần thì mình nhận"],
    after: (m: number) => [`đang vá xe, ${m} phút nữa mới đi được`, `chờ mình ${m}p nữa nhé`],
    areas: (a: string) => [`mình chỉ đi hướng ${a} thôi`, `cho mình đơn khu ${a} thì đi`],
    never: ["hôm nay mình nghỉ rồi", "xe hỏng rồi, không chạy được nữa"],
  },
  cham: {
    max: (n: number) => [`thùng chứa được cỡ ${word(n)} gói là đầy r`, plain(`ôm hết chỗ đó sao nổi, bớt lại còn ${n} đơn thì đi`), `đang chở sẵn 12 đơn bên app khác, nhét thêm được ${n} đơn nữa là cùng`, `lấy ${word(n)} cái đc ko, nhiều hơn là chịu`, plain(`k phải chê đâu nhưng ${word(n)} đơn trở xuống mình mới chạy nha`)],
    km: (k: number) => [`xăng còn ít, vòng nào dưới ${k}km thì ok`, plain(`tổng đường tầm ${k} cây đổ lại thì mình lấy`), `đi đâu mà xa dữ, ${k} cây là hết mức của mình`],
    far: ["ôi tận đó thì về tới nhà tối mịt", "loanh quanh gần kho thì mình chạy chứ đi vậy oải lắm", plain("chỗ đó xa lắc, thôi nha")],
    after: (m: number) => [m === 30 ? "đang ăn cơm, nửa tiếng nữa rồi tính" : `đang chở con về, ${m} phút nữa quay lại lấy được`, plain(`kẹt chút việc, tầm ${m}p nữa mình ghé`), `bánh xe xẹp, chắc ${m} phút nữa vá xong`],
    areas: (a: string) => [`nhà mình phía ${a}, tiện đường thì chở chứ ngược lại thì thôi`, plain(`mấy đơn bên ${a} thì lấy, còn lại không nha`), `chỉ rành đường khu ${a}`],
    never: ["con bệnh phải về rồi, bữa khác nha", "mới té xe, đang ở bệnh viện", plain("thôi nay đủ chỉ tiêu rồi, về ngủ"), "xe chết máy kéo ra tiệm rồi, chắc mai mới lấy"],
  },
};
export type Set_ = keyof typeof SAY;

const speak = (why: Why, t: number, r: () => number, set: Set_): { text: string; truth: Answer["truth"] } => {
  const pick = (xs: string[]) => xs[Math.floor(r() * xs.length)];
  const S = SAY[set];
  if (why.never) return { text: pick(S.never), truth: { never: true } };
  const out: string[] = [];
  const truth: Answer["truth"] = {};
  if (why.after !== undefined && why.after > t) { const inMin = Math.max(5, Math.ceil((why.after - t) / 5) * 5); out.push(pick(S.after(inMin))); truth.inMin = inMin; }
  if (why.areas) { out.push(pick(S.areas(why.areas[0]))); truth.areas = why.areas; }
  if (why.max !== undefined) { out.push(pick(S.max(why.max))); truth.max = why.max; }
  if (why.km !== undefined) { if (r() < 0.5) { out.push(pick(S.km(Math.floor(why.km)))); truth.km = Math.floor(why.km); } else { out.push(pick(S.far)); truth.far = true; } }
  return { text: out.join(", ") || "ok gửi lại đi", truth };
};

export class Sim2 extends Sim {
  answers: Answer[] = [];
  asks: { code: string; at: number }[] = [];
  borrows: { hub: Near; at: number }[] = [];
  asked = new Set<string>();
  near: Near[];
  saved = { asked: 0, answered: 0, borrowAsked: 0, borrowed: 0, borrowKm: 0 };
  constructor(c: Case & { nearHubs?: Near[] }, seed: number, readonly set: Set_) {
    super(c, seed);
    const r = random(seed * 31 + c.name.length * 7 + 5);
    for (let i = 0; i < 5; i++) r();
    this.near = [1, 2, 3].map((i): Near => {
      const km = Math.round((3 + r() * 10) * 10) / 10, room = 14 + Math.floor(r() * 12), x = r();
      const reply: Reply = x < 0.7 ? () => "yes" : x < 0.85 ? Object.assign((o: { n: number }) => (o.n <= 6 ? "yes" as const : "no" as const), { why: { max: 6 } }) : Object.assign(() => "no" as const, { why: { never: true } });
      return { code: `KHO-${"BCD"[i - 1]}`, km, idle: Math.floor(r() * 4), lend: r() < 0.65, asked: false, person: { code: `MUON-${"BCD"[i - 1]}`, kind: "shipper", own: true, room, onDuty: true, km: 0, reply, wakes: null } };
    }).sort((a, b) => a.km - b.km);
    const talk = random(seed * 17 + 3);
    for (let i = 0; i < 5; i++) talk();
    // Đã trả lời lý do rồi thì những lần từ chối TRƯỚC đó không còn cấm mời lại; từ chối lần nữa thì cấm hẳn.
    this.saidNo = (p, id) => { const at = this.answers.find((a) => a.code === p.code)?.t ?? -1; return p.said.some((x) => x.id === id && x.what === "no" && x.t > at); };
    const act = this.act, wait = this.wait, open = this.open;
    this.act = (acts) => {
      const refused: string[] = [];
      const no = (why: string) => { refused.push(why); this.s.blocked++; };
      const rest: Act[] = [];
      for (const a of acts) {
        if (a.kind === "ask") {
          const p = this.person(a.driver);
          if (!p?.said.some((x) => x.what === "no") || this.asked.has(a.driver)) { no(`Không hỏi được ${a.driver}`); continue; }
          this.asked.add(a.driver); this.s.bothers++; this.saved.asked++;
          this.asks.push({ code: a.driver, at: this.t + 1 + Math.floor(talk() * 4) });
          this.s.log.push(`${this.t}' hỏi ${a.driver} vì sao từ chối`);
        } else if (a.kind === "borrow") {
          const hub = this.near.find((h) => h.code === a.hub);
          if (!hub || hub.asked || hub.idle === 0) { no(`Không mượn được của ${a.hub}`); continue; }
          hub.asked = true; this.s.bothers++; this.saved.borrowAsked++;
          this.borrows.push({ hub, at: this.t + 3 + Math.floor(talk() * 8) });
          this.s.log.push(`${this.t}' hỏi mượn người của ${hub.code}, cách ${hub.km} km`);
        } else rest.push(a);
      }
      return [...refused, ...act(rest)];
    };
    const look = () => JSON.stringify([this.s.log.length, this.offers.length, this.people.map((p) => [p.onDuty, p.busyUntil > 0, !!p.back])]);
    this.wait = (max = 30) => {
      const until = Math.min(HORIZON, this.t + Math.max(1, Math.round(max)));
      while (this.t < until) {
        const before = look();
        wait(1);
        for (const a of this.asks.filter((x) => x.at <= this.t)) {
          this.asks.splice(this.asks.indexOf(a), 1);
          const p = this.person(a.code)!;
          if (!p.reply.why || talk() < 0.15) { this.s.log.push(`${this.t}' ${a.code} không trả lời câu hỏi`); continue; }
          const at = p.said.filter((x) => x.what === "no").at(-1)!.t;
          const xs = p.said.filter((x) => x.t === at).map((x) => this.c.parcels.find((y) => y.id === x.id)!);
          const { text, truth } = speak(p.reply.why, this.t, talk, set);
          const areas = [...new Set(xs.map((x) => x.area))];
          this.answers.push({ code: a.code, text, truth, t: this.t, n: xs.length, km: Math.round(routeOf(HUB, xs.map(this.stop), this.courier(p), this.t * 60_000).km), areas });
          this.saved.answered++;
          this.s.log.push(`${this.t}' ${a.code}: "${text}"`);
        }
        for (const b of this.borrows.filter((x) => x.at <= this.t)) {
          this.borrows.splice(this.borrows.indexOf(b), 1);
          if (!b.hub.lend) { this.s.log.push(`${this.t}' ${b.hub.code} không cho mượn`); continue; }
          const min = Math.ceil((b.hub.km / 25) * 60);
          this.people.push({ ...b.hub.person, room: 0, back: { at: this.t + min, room: b.hub.person.room }, busyUntil: 0, nudgedAt: null, asked: 0, said: [] });
          this.s.km += 2 * b.hub.km; this.saved.borrowed++; this.saved.borrowKm += 2 * b.hub.km; // đi và về tính đủ
          this.s.log.push(`${this.t}' ${b.hub.code} cho mượn ${b.hub.person.code}, ${min} phút nữa tới`);
        }
        if (look() !== before) return;
      }
    };
    this.open = open;
  }
}

// ---------- CA MỚI: ai cũng từ chối, mỗi người một lý do ----------
const fits = (why: Why): Reply => Object.assign((o: { n: number; km: number; t: number; areas: string[] }) =>
  !why.never && o.n <= (why.max ?? 99) && o.km <= (why.km ?? 999) && o.t >= (why.after ?? 0) && (!why.areas || o.areas.every((a) => why.areas!.includes(a))) ? "yes" as const : "no" as const, { why });
export const moreCases = (seed: number): Case[] => {
  const r = random(seed * 6007 + 29);
  for (let i = 0; i < 5; i++) r();
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const area = (name: string, n: number, kmN: number, kmE: number, due: () => number | null = () => null) =>
    Array.from({ length: n }, () => ({ area: name, at: { lat: HUB.lat + (kmN + (r() - 0.5) * 3) / 111, lng: HUB.lng + (kmE + (r() - 0.5) * 3) / 109 }, due: due() }));
  const list = (...xs: ReturnType<typeof area>[]): Parcel[] => xs.flat().map((x, i) => ({ id: `k${i + 1}`, ...x }));
  const team = (...ps: [number, Why, Partial<Person>?][]): Person[] => ps.map(([room, why, o], i) => ({ code: `SP-${String(i + 1).padStart(3, "0")}`, kind: "shipper", own: true, room, onDuty: true, km: Math.round(r() * 30) / 10, reply: fits(why), wakes: null, ...o }));
  const N = () => area("Bắc", int(8, 12), 5, 0), D = () => area("Đông", int(8, 12), 0, 5), S = () => area("Nam", int(8, 12), -5, 0), T = () => area("Tây", int(8, 12), 0, -5);
  return [
    { name: "Ai cũng từ chối, mỗi người một lý do", parcels: list(N(), S()), people: team([20, { max: int(3, 6) }], [20, { areas: ["Bắc"] }], [15, { after: int(30, 50) }], [20, { never: true }], [18, { km: int(9, 12) }]) },
    { name: "Xe hỏng, lát nữa mới đi được", parcels: list(D(), T()), people: team([20, { after: int(25, 40) }], [20, { after: int(35, 60) }], [15, { never: true }]) },
    { name: "Mỗi người chỉ đi một hướng", parcels: list(N(), D(), T()), people: team([20, { areas: ["Tây"] }], [20, { areas: ["Bắc"] }], [20, { areas: ["Đông"] }], [12, { never: true }]) },
    { name: "Chỉ nhận rất ít", parcels: list(N(), D()), people: team([15, { max: int(2, 4) }], [15, { max: int(2, 4) }], [15, { max: int(2, 5) }], [15, { max: int(3, 5) }], [15, { max: 3 }]) },
    { name: "Ngại xa và muốn ít", parcels: list(N(), S(), area("Gần kho", 6, 1, 1)), people: team([20, { km: int(9, 12), max: int(4, 7) }], [20, { km: int(9, 13) }], [20, { km: int(8, 11) }], [15, { max: 5 }]) },
    { name: "Cả kho hết người", parcels: list(T(), S()), people: team([20, { never: true }], [20, { never: true }], [20, {}, { onDuty: false }]) },
    { name: "Đơn gấp, ai cũng từ chối", parcels: list(area("Bắc", int(8, 11), 5, 0, () => (r() < 0.6 ? int(60, 100) : null)), D()), people: team([20, { areas: ["Đông"] }], [15, { max: int(4, 6) }], [20, { after: int(20, 30) }], [15, { never: true }]) },
    { name: "40 kiện, kho không đủ chỗ", parcels: list(N(), D(), S(), T()), people: team([8, {}], [9, { max: 5 }], [10, { areas: ["Nam"] }], [10, { never: true }]) },
  ];
};
export const allCases = (seed: number) => [...cases(seed), ...moreCases(seed)];
