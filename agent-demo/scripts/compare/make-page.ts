// Dựng trang bản đồ:  npx tsx scripts/compare/make-page.ts <ai.json> <trang.html>
import { readFileSync, writeFileSync } from "node:fs";
import { randomCases, scenes } from "./cases.js";
import { HUB, oldWay, optimiser, simulate, type Result, type Scene } from "./sim.js";

const NAMES = { cu: "Cách đang chạy", thuat_toan: "Thuật toán", ai_chon: "Thuật toán, AI chọn khi khó", ai_chon_luon: "Thuật toán, luôn hỏi AI", ai_tu_chia: "AI tự chia" };
const KEYS = Object.keys(NAMES) as (keyof typeof NAMES)[];
const ai = JSON.parse(readFileSync(process.argv[2], "utf8")) as Record<string, Record<string, Result & { sec: number }>>;

const slim = (s: Scene, r: Result) => ({
  ...Object.fromEntries((["km", "trips", "late", "lateMin", "wait", "doneMin"] as const).map((k) => [k, Math.round(r[k])])),
  list: r.list.map((l) => ({ start: Math.round(l.start), man: s.men.findIndex((m) => m.id === l.man), ids: l.ids.map((id) => s.orders.findIndex((o) => o.id === id)) })),
});
const page = async (s: Scene) => {
  const ways = ai[s.name] ?? { cu: await simulate(s, oldWay()), thuat_toan: await simulate(s, optimiser) };
  return {
    title: s.title,
    orders: s.orders.map((o) => [(o.at.lng - HUB.lng) * 109, (o.at.lat - HUB.lat) * 111, o.comes].map((v) => Math.round(v * 100) / 100)),
    ways: Object.fromEntries(KEYS.filter((k) => ways[k]).map((k) => [k, slim(s, ways[k])])),
  };
};
const cases = [...scenes(), ...randomCases(12)];
const whole = Object.values(ai).filter((r) => KEYS.every((k) => r[k]));
const rows = KEYS.map((k) => {
  const s = (f: (r: Result & { sec: number }) => number) => whole.reduce((n, r) => n + f(r[k]), 0);
  return [NAMES[k], s((r) => r.km), s((r) => r.trips), s((r) => r.late), s((r) => r.wait) / whole.length, s((r) => r.aiCalls), s((r) => r.sec) < 2 ? "dưới 1 giây" : `${Math.round(s((r) => r.sec) / whole.length)} giây`];
});
const data = {
  names: NAMES,
  scenes: await Promise.all(cases.map(page)),
  sum: {
    title: "Nhờ AI chia đơn không hơn thuật toán",
    head: ["Km", "Chuyến", "Đơn trễ", "Phút chờ", "Lần hỏi AI", "Tính mỗi bài"], rows,
    note: `Cộng ${whole.length} tình huống đã chạy đủ năm cách. Phút chờ là trung bình mỗi khách. AI ở đây là Gemini bản miễn phí, khi tự chia có ${whole.reduce((n, r) => n + r.ai_tu_chia.bad, 0)} lần trả lời sai luật nên phải dùng cách đang chạy thay. Tình huống nào chỉ có hai cách để chọn là chưa chạy với AI.`,
  },
};
writeFileSync(process.argv[3], readFileSync(new URL("./page.html", import.meta.url), "utf8").replace("__DATA__", () => JSON.stringify(data).replaceAll("<", "\\u003c")));
