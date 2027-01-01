// HAI CÁCH CÓ AI: AI chọn trong các phương án thuật toán đưa ra, và AI tự chia đơn từ đầu.
import { callModel, isSkippable } from "../../src/gemini-brain.js";
import { chooseOption, type Job } from "../../src/choose-graph.js";
import { HUB, oldWay, optionsAt, unpinned, type Decision, type Way } from "./sim.js";

/** Không đụng tới mô hình đầu danh sách: agent đang chạy thật cần hạn mức của nó. */
export const TEST_MODELS = ["gemini-3.5-flash", "gemini-3.1-flash-lite"];

export const aiChooses = (always: boolean): Way => async ({ t, orders, free, scene }) => {
  const plan = optionsAt(orders, free, t, scene.men.length);
  if (plan.options.length === 0) return { loads: unpinned(orders, free, new Set()) };
  const job: Job = {
    hubId: "h", hubName: "Kho mẫu", legKind: "last_mile", toHubName: null, count: orders.length, clear: plan.clear, rest: [], later: [],
    options: plan.options.map((o) => ({
      kind: o.kind, km: Math.round(o.km), late: o.late, lateMin: Math.round(o.lateMin),
      loads: o.trips.map((x) => ({ orderIds: x.stopIds, driverId: x.courierId, driverCode: x.courierId, km: Math.round(x.km), minutes: Math.round(x.minutes), late: x.lateIds.length })),
    })),
  };
  const c = await chooseOption(job, { always, models: TEST_MODELS, budgetMs: 60_000 });
  const loads = job.options[c.index].loads.map((l) => ({ ids: l.orderIds, man: l.driverId }));
  return {
    loads: [...loads, ...unpinned(orders, free, new Set(loads.map((l) => l.man)))],
    aiCalls: Number(c.askedAI), aiErrors: Number(c.askedAI && !c.fromAI),
  };
};

const SPLIT = `Bạn chia đơn cho shipper của một kho. Kho ở toạ độ 0,0. Toạ độ tính bằng km, đường thật dài hơn đường chim bay 1,3 lần.
Xe chạy 25 km/giờ, mỗi điểm giao mất 5 phút. Mỗi shipper chạy một chuyến, không quá số chỗ trống.
Hãy chia sao cho tổng chi phí nhỏ nhất. Chi phí = tổng km + 3 cho mỗi chuyến + 0,5 cho mỗi phút trễ hạn (gấp đôi với đơn đã hẹn)
+ 0,02 cho mỗi phút mỗi khách phải chờ + 0,5 cho mỗi phút của chuyến dài quá 240 phút.
Giao hết đơn nếu còn đủ chỗ. Không cần dùng hết shipper. Mỗi đơn chỉ thuộc một chuyến.`;

export const aiSplits = (): Way => {
  const old = oldWay();
  return async (s) => {
    const { t, orders, free } = s;
    const men = free.map((m) => `${m.id}: ${m.room} chỗ, đang ở ${km(m.pos)}`).join("\n");
    const list = orders.map((o) => `${o.id}: ${km(o.at)}${o.due === null ? "" : `, giao trong ${Math.round(o.due - t)} phút nữa${o.appointment ? ", đã hẹn với khách" : ""}`}`).join("\n");
    for (const model of TEST_MODELS) {
      try {
        const reply = await callModel({
          model, deadline: Date.now() + 60_000, system: SPLIT,
          contents: [{ role: "user", parts: [{ text: `Shipper:\n${men}\n\nĐơn:\n${list}` }] }],
          json: { type: "object", required: ["chuyen"], properties: { chuyen: { type: "array", items: { type: "object", required: ["shipper", "don"], properties: { shipper: { type: "string" }, don: { type: "array", items: { type: "string" } } } } } } },
        });
        const text = (reply.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join("");
        const loads = check(text, s);
        if (loads) return { loads, aiCalls: 1, model };
        return { ...(await old(s)), aiCalls: 1, bad: 1, model }; // phương án sai: lần này dùng cách cũ
      } catch (err) {
        if (!isSkippable(err)) throw err;
      }
    }
    return { ...(await old(s)), aiCalls: 1, aiErrors: 1 };
  };
};
const km = (p: { lat: number; lng: number }) => `${((p.lng - HUB.lng) * 109).toFixed(1)},${((p.lat - HUB.lat) * 111).toFixed(1)}`;

/** Đúng người, đúng đơn, không trùng, không quá chỗ. Thiếu đơn dù còn chỗ cũng là sai. */
const check = (text: string, { orders, free }: Parameters<Way>[0]): Decision["loads"] | null => {
  try {
    const { chuyen } = JSON.parse(text) as { chuyen: { shipper: string; don: string[] }[] };
    const loads = chuyen.filter((c) => c.don.length > 0).map((c) => ({ ids: c.don, man: c.shipper }));
    const ids = loads.flatMap((l) => l.ids);
    const room = free.reduce((n, m) => n + m.room, 0);
    const good =
      new Set(ids).size === ids.length && ids.every((id) => orders.some((o) => o.id === id)) &&
      new Set(loads.map((l) => l.man)).size === loads.length &&
      loads.every((l) => l.ids.length <= (free.find((m) => m.id === l.man)?.room ?? -1)) &&
      ids.length === Math.min(room, orders.length);
    return good ? loads : null;
  } catch {
    return null;
  }
};
