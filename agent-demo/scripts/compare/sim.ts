// MÔ PHỎNG CHUNG cho mọi cách chia đơn: cùng đơn, cùng người, cùng một "trọng tài" tính km và giờ.
// Đường = đường chim bay x 1,3; 25 km/giờ; mỗi điểm dừng 5 phút. Người chở xong chuyến thì từ điểm cuối quay về kho lấy tiếp.

import { MAX_LOAD, planGroups, planSends, type Queue } from "../../src/grouping.js";
const server = process.env.TRACKING_SRC ?? "D:/DA2/E-Commerce/be-e.commerce/services/trackingServices/src";
const planner = (await import(`file:///${server}/dispatch/planner.ts`)) as typeof import("../../../E-Commerce/be-e.commerce/services/trackingServices/src/dispatch/planner");
export const { fairShare, pickStops, planLastMile, routeOf, roadKm } = planner.default ?? planner;

export type Order = { id: string; at: { lat: number; lng: number }; /** phút */ comes: number; due: number | null; appointment: boolean; pin: boolean };
export type Man = { id: string; room: number };
export type Scene = { name: string; title: string; orders: Order[]; men: Man[]; /** Tỉ lệ từ chối lời mời. */ declines?: number };
export type SimTrip = { man: string; start: number; ids: string[]; km: number; late: number };
export type Result = {
  km: number; trips: number; late: number; lateMin: number; /** trung bình khách chờ từ lúc có đơn, phút */ wait: number; doneMin: number; stuck: number; bad: number; aiCalls: number; aiErrors: number;
  slowestMs: number; list: SimTrip[]; models: string[];
};
type Free = Man & { pos: { lat: number; lng: number } };
export type Decision = { loads: { ids: string[]; man: string }[]; bad?: number; aiCalls?: number; aiErrors?: number; model?: string };
export type Way = (s: { t: number; orders: Order[]; free: Free[]; scene: Scene }) => Promise<Decision>;

export const HUB = { lat: 10.7295, lng: 106.7218 };
export const random = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed / 0x7fffffff);
const MIN = 60_000;
export const stopOf = (o: Order) => ({ id: o.id, at: o.at, from: null, due: o.due === null ? null : o.due * MIN, appointment: o.appointment });
export const courierOf = (m: Free) => {
  const backKm = roadKm(m.pos, HUB);
  return { id: m.id, room: m.room, backKm, backMin: backKm / (25 / 60), loaded: [], second: false };
};
export const urgent = (a: Order, b: Order) => Number(b.appointment) - Number(a.appointment) || (a.due ?? 1e9) - (b.due ?? 1e9) || (a.id < b.id ? -1 : 1);

const vague = (n: number) => Math.round(n * 100) / 100;
/** Cách cũ, đúng như đang chạy: gom kiện cách nhau không quá 3 km, tối đa 30, mời người rảnh gần kho nhất. */
export const oldWay = (): Way => {
  let waiting: { ids: string[]; since: number }[] = [];
  return async ({ t, orders, free }) => {
    const by = new Map(orders.map((o) => [o.id, o]));
    const heading = (ids: string[]) => ({
      hubId: "h", toHubId: null, legKind: "last_mile" as const, shop: null,
      points: ids.flatMap((id) => (by.get(id)!.pin ? [{ lat: vague(by.get(id)!.at.lat), lng: vague(by.get(id)!.at.lng) }] : [])),
    });
    waiting = waiting.map((w) => ({ ...w, ids: w.ids.filter((id) => by.has(id)) })).filter((w) => w.ids.length > 0);
    const known = new Set(waiting.flatMap((w) => w.ids));
    const fresh = orders.filter((o) => !known.has(o.id)).sort((a, b) => (a.due ?? 1e9) - (b.due ?? 1e9) || a.comes - b.comes);
    const q: Queue = { parcels: fresh.map((o) => ({ orderId: o.id, ...heading([o.id]) })), waiting: [], loading: [] };
    waiting.push(...planSends(q, 3).map((s) => ({ ids: s.orderIds, since: t })));
    const near = [...free].sort((a, b) => roadKm(a.pos, HUB) - roadKm(b.pos, HUB) || (a.id < b.id ? -1 : 1));
    const loads: Decision["loads"] = [];
    const give = () => {
      waiting = waiting.filter((w) => {
        const i = near.findIndex((m) => m.room >= w.ids.length);
        if (i < 0) return true;
        loads.push({ ids: w.ids, man: near.splice(i, 1)[0].id });
        return false;
      });
    };
    give();
    // Lượt chưa ai nhận thì gom lại, nếu có người từng chở nổi cả nhóm.
    const groups = planGroups({ parcels: [], loading: [], waiting: waiting.map((w, i) => ({ dispatchId: String(i), count: w.ids.length, createdAt: "", ...heading(w.ids) })) }, 3);
    const most = Math.max(0, ...free.map((m) => m.room));
    for (const g of groups) {
      const parts = g.dispatchIds.map((i) => waiting[Number(i)]);
      const ids = parts.flatMap((p) => p.ids);
      if (ids.length > most || ids.length > MAX_LOAD) continue;
      parts[0].ids = ids;
      parts.slice(1).forEach((p) => (p.ids = []));
    }
    waiting = waiting.filter((w) => w.ids.length > 0);
    return { loads };
  };
};

export const optionsAt = (orders: Order[], free: Free[], t: number, team: number) => {
  const all = free.map(courierOf).sort((a, b) => a.backKm - b.backKm || (a.id < b.id ? -1 : 1)).slice(0, 25);
  const men = fairShare(all, orders.length, team);
  const stops = pickStops(orders.filter((o) => o.pin).sort(urgent).map(stopOf), men.reduce((n, m) => n + m.room, 0), 60, t * MIN);
  return planLastMile(HUB, stops, men, t * MIN);
};
/** Kiện không ghim vị trí: máy chủ không tính được, đi từng kiện như cách cũ. */
export const unpinned = (orders: Order[], free: Free[], used: Set<string>) =>
  orders.filter((o) => !o.pin).flatMap((o) => {
    const m = free.find((x) => !used.has(x.id) && x.room > 0);
    return m ? (used.add(m.id), [{ ids: [o.id], man: m.id }]) : [];
  });
export const optimiser: Way = async ({ t, orders, free, scene }) => {
  const loads = (optionsAt(orders, free, t, scene.men.length).options[0]?.trips ?? []).map((x) => ({ ids: x.stopIds, man: x.courierId }));
  return { loads: [...loads, ...unpinned(orders, free, new Set(loads.map((l) => l.man)))] };
};

export async function simulate(scene: Scene, way: Way, seed = 1): Promise<Result> {
  const r = random(seed);
  const open = new Map<string, Order>();
  const men = scene.men.map((m) => ({ ...m, pos: HUB, freeAt: 0 }));
  const coming = [...scene.orders].sort((a, b) => a.comes - b.comes);
  const out: Result = { km: 0, trips: 0, late: 0, lateMin: 0, wait: 0, doneMin: 0, stuck: 0, bad: 0, aiCalls: 0, aiErrors: 0, slowestMs: 0, list: [], models: [] };
  const sent = new Set<string>();
  let idle = 0;
  for (let t = 0; t < 3000 && (coming.length > 0 || open.size > 0); t++) {
    while (coming[0]?.comes <= t) open.set(coming[0].id, coming.shift()!);
    const free = men.filter((m) => m.freeAt <= t);
    if (open.size === 0 || free.length === 0) continue;
    const started = performance.now();
    const d = await way({ t, orders: [...open.values()], free, scene });
    out.slowestMs = Math.max(out.slowestMs, performance.now() - started);
    out.bad += d.bad ?? 0;
    out.aiCalls += d.aiCalls ?? 0;
    out.aiErrors += d.aiErrors ?? 0;
    if (d.model && !out.models.includes(d.model)) out.models.push(d.model);
    const used = new Set<string>();
    for (const l of d.loads) {
      let m = free.find((x) => x.id === l.man)!;
      if (used.has(m.id)) throw new Error(`${scene.name}: ${m.id} bị giao hai chuyến cùng lúc`);
      if (scene.declines && r() < scene.declines) {
        const other = free.find((x) => x !== m && !used.has(x.id) && !d.loads.some((y) => y.man === x.id) && x.room >= l.ids.length);
        if (!other) continue; // không ai khác: để lần sau
        m = other;
      }
      if (l.ids.length > m.room) throw new Error(`${scene.name}: ${m.id} bị giao quá sức chở`);
      const orders = l.ids.map((id) => {
        if (sent.has(id) || !open.has(id)) throw new Error(`${scene.name}: ${id} bị giao hai lần`);
        return open.get(id)!;
      });
      used.add(m.id);
      const trip = routeOf(HUB, orders.map(stopOf), courierOf(m), t * MIN);
      out.wait += (trip.waitMin + orders.reduce((n, o) => n + t - o.comes, 0)) / scene.orders.length;
      for (const id of l.ids) { sent.add(id); open.delete(id); }
      out.km += trip.km;
      out.trips++;
      out.late += trip.lateIds.length;
      out.lateMin += trip.lateMin;
      out.list.push({ man: m.id, start: t, ids: trip.stopIds, km: Math.round(trip.km * 10) / 10, late: trip.lateIds.length });
      m.pos = orders.find((o) => o.id === trip.stopIds.at(-1))!.at;
      m.freeAt = t + trip.minutes;
      out.doneMin = Math.max(out.doneMin, m.freeAt);
    }
    // Ai cũng rảnh mà 15 phút không đi được: lượt kẹt, người của kho phải tự chia đôi.
    idle = d.loads.length === 0 && free.length === men.length ? idle + 1 : 0;
    if (idle >= 15) {
      out.stuck++;
      idle = 0;
      const half = [...open.values()].slice(0, Math.max(...men.map((m) => m.room)));
      const m = [...men].sort((a, b) => b.room - a.room)[0];
      const trip = routeOf(HUB, half.map(stopOf), courierOf(m), t * MIN);
      out.wait += (trip.waitMin + half.reduce((n, o) => n + t - o.comes, 0)) / scene.orders.length;
      half.forEach((o) => { sent.add(o.id); open.delete(o.id); });
      Object.assign(out, { km: out.km + trip.km, trips: out.trips + 1, late: out.late + trip.lateIds.length, lateMin: out.lateMin + trip.lateMin });
      out.list.push({ man: m.id, start: t, ids: trip.stopIds, km: Math.round(trip.km * 10) / 10, late: trip.lateIds.length });
      m.pos = half.find((o) => o.id === trip.stopIds.at(-1))!.at;
      m.freeAt = t + trip.minutes;
      out.doneMin = Math.max(out.doneMin, m.freeAt);
    }
  }
  if (sent.size !== scene.orders.length) throw new Error(`${scene.name}: còn ${scene.orders.length - sent.size} kiện chưa giao`);
  return out;
}
