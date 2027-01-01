// BA CÁCH QUYẾT ĐỊNH cho cùng một vòng lặp: thuật toán, AI tự nghĩ, AI chọn trong các cách hợp luật.
import { callModel, isSkippable } from "../../src/gemini-brain.js";
import type { Act, Decide, Decision } from "../../src/stuck-loop.js";
import { AGAIN, HORIZON, WINDOW, type Parcel, type Sim } from "./loop-world.js";

export const MODEL = process.env.LOOP_MODEL ?? "gemini-3.5-flash-lite";
const MAX_AI = 15;
export type Use = { calls: number; failed: number; ms: number; bad: number; /** Số lần AI chọn khác thuật toán. */ differs: number; asked: number };
export const newUse = (): Use => ({ calls: 0, failed: 0, ms: 0, bad: 0, differs: 0, asked: 0 });

// ---------- THUẬT TOÁN ----------
type Invite = { driver: string; ids: string[]; km: number; minutes: number; late: number };
type Plan = { invites: Invite[]; held: { driver: string; ids: string[]; inMin: number }[]; nudges: string[]; left: number };
type How = { kind?: number; cap?: number; hold?: string; learn?: boolean; /** Bỏ qua những người này. */ skip?: string[] };
/** Rút kinh nghiệm: từ chối thì lần sau mời nửa số kiện, từ chối 3 lần thì thôi. Lỡ lời mời không tính. */
export const limitOf = (p: Sim["people"][number]): number => {
  const noes = [...new Set(p.said.filter((s) => s.what === "no").map((s) => s.t))].map((t) => p.said.filter((s) => s.t === t).length);
  return noes.length === 0 ? 99 : noes.length >= 3 ? 0 : Math.max(1, Math.floor(Math.min(...noes) / 2));
};

export const plan = (w: Sim, how: How = {}): Plan => {
  const out: Plan = { invites: [], held: [], nudges: [], left: 0 };
  const can = w.people.filter((p) => p.own && p.kind === "shipper" && p.onDuty && !w.pending(p) && p.busyUntil <= w.t && p.room > 0 && p.code !== how.hold && !how.skip?.includes(p.code) && (!how.learn || limitOf(p) > 0));
  let pool = can.map((p) => ({ ...w.courier(p), room: Math.min(p.room, how.cap ?? 99, how.learn ? limitOf(p) : 99) }));
  let rest = [...w.waiting];
  const h = how.hold ? w.person(how.hold)! : null;
  if (h) pool.push({ ...w.courier(h), room: h.back?.room ?? h.room, backMin: h.onDuty ? Math.max(h.back?.at ?? 0, h.busyUntil) - w.t : 10 });
  const take = (driver: string, xs: Parcel[], t: { km: number; minutes: number; lateIds: string[] }) => {
    if (driver === how.hold) out.held.push({ driver, ids: xs.map((x) => x.id), inMin: Math.round(pool.find((c) => c.id === driver)!.backMin) });
    else out.invites.push({ driver, ids: xs.map((x) => x.id), km: t.km, minutes: t.minutes, late: t.lateIds.length });
    rest = rest.filter((x) => !xs.includes(x));
  };
  const passed: typeof pool = [];
  while (rest.length > 0 && pool.length > 0) {
    const options = w.plan(rest, pool);
    const trips = (options[how.kind ?? 0] ?? options[0])?.trips ?? [];
    if (trips.length === 0) break;
    for (const t of trips) {
      const c = pool.find((x) => x.id === t.courierId)!;
      const xs = rest.filter((x) => t.stopIds.includes(x.id));
      if (xs.every((x) => w.mayAsk(w.person(c.id)!, x.id))) take(c.id, xs, t);
      else passed.push(c);
    }
    pool = pool.filter((c) => !trips.some((t) => t.courierId === c.id));
  }
  // Người từng từ chối kiện này vẫn có thể nhận kiện khác.
  for (const c of [...passed, ...pool]) {
    const ok = rest.filter((x) => w.mayAsk(w.person(c.id)!, x.id));
    const t = ok.length > 0 ? w.plan(ok, [c])[0]?.trips[0] : undefined;
    if (t) { pool = [c]; take(c.id, ok.filter((x) => t.stopIds.includes(x.id)), t); }
  }
  out.left = rest.length;
  if (h && !h.onDuty) out.nudges = h.nudgedAt === null ? [h.code] : [];
  else if (rest.length > 0) out.nudges = w.people.filter((p) => p.own && p.kind === "shipper" && !p.onDuty && p.nudgedAt === null).sort((a, b) => a.km - b.km).slice(0, 2).map((p) => p.code);
  return out;
};
export const actsOf = (p: Plan): Act[] => [...p.invites.map((i): Act => ({ kind: "invite", driver: i.driver, ids: i.ids })), ...p.nudges.map((driver): Act => ({ kind: "nudge", driver }))];
/** Còn gì để đợi không. */
export const hope = (w: Sim) =>
  w.offers.length > 0 ||
  w.people.some((p) => p.own && p.kind === "shipper" && (
    (p.onDuty && (p.busyUntil > w.t || (p.back && p.back.at > w.t)) && w.waiting.some((x) => !w.saidNo(p, x.id))) ||
    (!p.onDuty && p.nudgedAt !== null && w.t - p.nudgedAt < 60) ||
    (p.onDuty && w.waiting.some((x) => { const m = p.said.filter((s) => s.id === x.id); return m.length === 1 && m[0].what === "silent" && w.t - m[0].t < AGAIN; }))
  ));
const decided = (w: Sim, p: Plan): Decision => ({ acts: actsOf(p), stop: actsOf(p).length === 0 && !hope(w), waitMin: 10 });
export const byCode = (w: Sim, learn: boolean): Decide => async () => decided(w, plan(w, { learn }));

// ---------- AI THẤY GÌ: mã, số chỗ, km tròn, câu trả lời. Không địa chỉ, không tính nết. ----------
const areaLine = (w: Sim, name: string) => {
  const xs = w.waiting.filter((x) => x.area === name);
  const due = xs.filter((x) => x.due !== null).map((x) => Math.round(x.due! - w.t));
  const km = Math.round(xs.reduce((n, x) => n + w.stop(x).at.lat * 0 + dist(x), 0) / xs.length);
  return `${name}: ${xs.length} kiện, cách kho khoảng ${km} km${due.length ? `, ${due.length} kiện phải giao trong ${Math.min(...due)} đến ${Math.max(...due)} phút` : ""}`;
};
const dist = (x: Parcel) => Math.hypot((x.at.lat - 10.7295) * 111, (x.at.lng - 106.7218) * 109) * 1.3;
const personLine = (w: Sim, p: Sim["people"][number]) => {
  const free = Math.round(w.freeIn(p));
  const history = [...new Set(p.said.map((s) => `${s.t}`))].map((t) => {
    const xs = p.said.filter((s) => `${s.t}` === t);
    const areas = [...new Set(xs.map((s) => w.c.parcels.find((x) => x.id === s.id)!.area))].map((a) => `${xs.filter((s) => w.c.parcels.find((x) => x.id === s.id)!.area === a).length} kiện ${a}`).join(" và ");
    return `phút ${t} ${xs[0].what === "no" ? "từ chối" : "không trả lời"} ${areas}`;
  });
  // Từng từ chối hay lỡ thì nói rõ còn mời được kiện nào: thuật toán biết điều này nên AI cũng phải biết.
  const may = w.waiting.filter((x) => w.mayAsk(p, x.id));
  const still = p.said.length === 0 ? "" : may.length === 0 ? "lúc này không mời được kiện nào nữa" : `vẫn mời được ${areasOf(w, may.map((x) => x.id))}`;
  return [
    `${p.code}: ${p.kind === "truck" ? "xe hàng" : "shipper"} ${p.own ? "kho này" : "kho khác"}`, `trống ${p.room} chỗ`, p.onDuty ? "đang bật nhận việc" : "đang tắt nhận việc", `cách kho ${p.km} km`,
    p.back ? `còn ${p.back.at - w.t} phút nữa xong việc, khi đó trống ${p.back.room} chỗ` : "", p.busyUntil > w.t ? `đang đi giao, ${free} phút nữa về` : "", w.pending(p) ? "đang chờ trả lời" : "",
    p.nudgedAt !== null ? `đã nhắn lúc phút ${p.nudgedAt}` : "", ...history, still,
  ].filter(Boolean).join(", ");
};
const picture = (w: Sim, refused: string[]) =>
  `Phút thứ ${w.t}, dừng ở phút ${HORIZON}.\n\nKiện đang kẹt:\n${[...new Set(w.waiting.map((x) => x.area))].map((a) => areaLine(w, a)).join("\n")}` +
  `\n\nNgười chở:\n${w.people.map((p) => personLine(w, p)).join("\n")}` +
  `\n\nĐang chờ trả lời: ${w.offers.map((o) => `${o.p.code} ${o.parcels.length} kiện`).join(", ") || "không ai"}` + (refused.length ? `\n\nVừa bị chặn: ${refused.join("; ")}` : "");
const GOAL = `Bạn xử lý các đơn giao tận nhà đang kẹt của một kho. Bạn quyết định, hệ thống làm ngay, rồi bạn được xem kết quả và quyết định tiếp.
Mục tiêu theo thứ tự: giao hết đơn, ít km và ít chuyến, đừng trễ đơn có hạn, đừng làm phiền nhiều người. Khách chờ lâu hơn một chút không sao.
Chi phí = 30 mỗi đơn không giao được + 1 mỗi km + 3 mỗi chuyến + 0,5 mỗi phút trễ hạn + 1 mỗi lần mời hoặc nhắn.
Mỗi người một tính: có người chỉ nhận ít kiện, có người ngại đi xa. Hãy đoán từ những lần họ trả lời. Lời mời hết hạn sau ${WINDOW} phút.
Luật: chỉ mời shipper của kho này, đang bật nhận việc, đủ chỗ, không đang đi giao, không đang chờ trả lời. Đã từ chối kiện nào thì không mời lại kiện đó.
Lỡ lời mời thì ${AGAIN} phút sau mới mời lại, một lần. Người đang tắt nhận việc chỉ nhắn được một lần.`;

export const ask = async (use: Use, system: string, text: string, json: unknown): Promise<any> => {
  use.asked++;
  await turn();
  const t = Date.now();
  use.calls++;
  try {
    const r = await callModel({ model: MODEL, deadline: Date.now() + 60_000, system, contents: [{ role: "user", parts: [{ text }] }], json });
    return JSON.parse((r.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join(""));
  } catch (err) {
    if (!(err instanceof SyntaxError) && !isSkippable(err)) throw err;
    use.failed++;
    return null;
  } finally {
    use.ms += Date.now() - t;
  }
};
// Hạn mức miễn phí khoảng 15 lần mỗi phút: mọi ca chạy cùng lúc xếp chung một hàng.
let slot = 0;
const turn = () => { slot = Math.max(Date.now(), slot + 4_300); return new Promise((r) => setTimeout(r, slot - Date.now())); };

// ---------- AI TỰ NGHĨ: chỉ có luật máy chủ chặn, không ai gợi ý hay làm hộ ----------
const FREE = `${GOAL}
Trả lời JSON. moi: danh sách lời mời gửi ngay, mỗi lời mời gồm shipper và số kiện lấy ở từng khu; một người nhận được nhiều khu. nhan_bat: mã những người cần nhắn bật nhận việc.
Người từng từ chối nhiều kiện vẫn có thể nhận ít kiện hơn, trong số còn mời được. cho_phut: xem lại sau tối đa bao nhiêu phút, có tin mới thì được xem sớm hơn. dung: true chỉ khi không còn ai mời được và không còn ai sắp về hay sắp bật nhận việc; lúc đó báo kho và dừng hẳn, đơn còn lại coi như không giao được.`;
const FREE_JSON = {
  type: "object", required: ["moi", "nhan_bat", "cho_phut", "dung"],
  properties: {
    moi: { type: "array", items: { type: "object", required: ["shipper", "khu"], properties: { shipper: { type: "string" }, khu: { type: "array", items: { type: "object", required: ["ten", "so_kien"], properties: { ten: { type: "string" }, so_kien: { type: "integer" } } } } } } },
    nhan_bat: { type: "array", items: { type: "string" } }, cho_phut: { type: "integer" }, dung: { type: "boolean" },
  },
};
export const byAI = (w: Sim, use: Use): Decide => async (refused) => {
  if (w.waiting.length === 0) return { acts: [], waitMin: 10 }; // chỉ còn đợi trả lời
  if (use.asked >= MAX_AI) return { acts: [], stop: w.offers.length === 0, waitMin: 10 };
  const a = await ask(use, FREE, picture(w, refused), FREE_JSON);
  if (!Array.isArray(a?.moi) || !Array.isArray(a.nhan_bat)) { use.bad++; return { acts: [], waitMin: 5 }; }
  const used = new Set<string>();
  const acts: Act[] = a.moi.map((i: any): Act => {
    const p = w.person(String(i.shipper));
    const ids = (Array.isArray(i.khu) ? i.khu : []).flatMap((g: any) => {
      // Trong khu, code lấy kiện người này được mời trước, rồi tới kiện gấp hơn.
      const xs = w.waiting.filter((x) => x.area === g.ten && !used.has(x.id)).sort((x, y) => (p ? Number(w.mayAsk(p, y.id)) - Number(w.mayAsk(p, x.id)) : 0) || (x.due ?? 1e9) - (y.due ?? 1e9)).slice(0, Math.max(0, g.so_kien));
      xs.forEach((x) => used.add(x.id));
      return xs.map((x) => x.id);
    });
    return { kind: "invite", driver: String(i.shipper), ids };
  });
  acts.push(...a.nhan_bat.map((d: unknown): Act => ({ kind: "nudge", driver: String(d) })));
  return { acts, stop: a.dung === true && acts.length === 0 && w.offers.length === 0, waitMin: Math.min(30, Math.max(1, Number(a.cho_phut) || 5)) };
};

// ---------- AI + LUẬT: code đưa ra các cách hợp luật, AI chọn; AI lỗi thì dùng thuật toán ----------
const candidates = (w: Sim): Plan[] => {
  const learn = true;
  const first = plan(w, { learn });
  const later = w.people.filter((p) => p.own && p.kind === "shipper" && !w.pending(p) && ((p.onDuty && ((p.back && p.back.at - w.t <= 45) || (p.busyUntil > w.t && p.busyUntil - w.t <= 45))) || (!p.onDuty && (p.nudgedAt === null || w.t - p.nudgedAt < 20))))
    .sort((a, b) => (b.back?.room ?? b.room) - (a.back?.room ?? a.room)).slice(0, 2);
  const all = [first, plan(w, { learn, kind: 1 }), plan(w, { learn, cap: Math.max(4, Math.ceil(Math.max(0, ...first.invites.map((i) => i.ids.length)) / 2)) }), ...later.map((p) => plan(w, { learn, hold: p.code }))];
  const seen = new Set<string>();
  return all.filter((p) => { const key = JSON.stringify([p.invites.map((i) => [i.driver, i.ids]).sort(), p.nudges]); return seen.has(key) ? false : (seen.add(key), true); });
};
const areasOf = (w: Sim, ids: string[]) => [...new Set(ids.map((id) => w.c.parcels.find((x) => x.id === id)!.area))].map((a) => `${ids.filter((id) => w.c.parcels.find((x) => x.id === id)!.area === a).length} ${a}`).join(", ");
const words = (w: Sim, p: Plan) => [
  ...p.invites.map((i) => `mời ${i.driver} ${i.ids.length} kiện (${areasOf(w, i.ids)}), ${Math.round(i.km)} km${i.late ? `, trễ ${i.late} đơn` : ""}`),
  ...p.held.map((h) => `giữ lại ${h.ids.length} kiện (${areasOf(w, h.ids)}) đợi ${h.driver}, khoảng ${h.inMin} phút nữa`),
  ...p.nudges.map((n) => `nhắn ${n} bật nhận việc`), p.left ? `${p.left} kiện chưa có ai` : "",
].filter(Boolean).join("; ") || "chưa làm gì, đợi tin mới";
const PICK = `${GOAL}
Hệ thống đã tính sẵn các cách hợp luật. Chọn một. Cách A là cách hệ thống tự chọn nếu không có bạn; nó không biết đoán tính người. Chỉ chọn cách khác khi có lý do rõ ràng từ tình hình. Trả lời JSON: ly_do ngắn, tiếng Việt có dấu, rồi ma.`;
export const byBoth = (w: Sim, use: Use): Decide => async () => {
  const all = w.waiting.length > 0 ? candidates(w) : [plan(w, { learn: true })];
  if (all.length === 1 || use.asked >= MAX_AI) return decided(w, all[0]);
  const keys = all.map((_, i) => "ABCDEF"[i]);
  const a = await ask(use, PICK, `${picture(w, [])}\n\nCác cách:\n${all.map((p, i) => `${keys[i]}. ${words(w, p)}.`).join("\n")}`, { type: "object", required: ["ly_do", "ma"], properties: { ly_do: { type: "string" }, ma: { type: "string", enum: keys } } });
  const i = keys.indexOf(a?.ma);
  if (i < 0) use.bad++;
  if (i > 0) { use.differs++; w.s.log.push(`${w.t}' AI chọn ${keys[i]}: ${String(a.ly_do).slice(0, 140)}`); }
  const chosen = all[Math.max(0, i)];
  return { ...decided(w, chosen), ...(chosen.held.length ? { stop: false } : {}) };
};
