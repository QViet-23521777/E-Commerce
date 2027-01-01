// AGENT TỰ GIAO VÀ GOM ĐƠN. Chạy song song với vòng "đơn kẹt" trong watch.ts, không gọi AI.
// Bật bằng AGENT_AUTO_DISPATCH=1. Quyết định nằm ở grouping.ts; máy chủ kiểm tra lại mọi thứ.

import { planGroups, planSends, type Queue } from "./grouping.js";
import { nextOn, nextPass } from "./next-pass.js";
import { plannedPass, plannerOn } from "./planned-dispatch.js";

const URL_BASE = process.env.TRACKING_AGENT_URL;
const SECRET = process.env.AGENT_SECRET;
const positive = (raw: string | undefined, fallback: number) => (Number(raw) > 0 ? Number(raw) : fallback);
const EVERY_SEC = Math.max(5, positive(process.env.AGENT_DISPATCH_SEC, 20));
const GROUP_KM = positive(process.env.AGENT_GROUP_KM, 3);
/** Lúc mới bật có thể tồn nhiều kiện: mỗi lần chỉ giao chừng này lượt. */
const MAX_PER_PASS = 20;
/** Máy chủ từ chối (kho không có người chở...) thì chờ rồi mới thử lại, không hỏi dồn. */
const REST_MS = 10 * 60_000;

export const autoDispatchOn = (): boolean => process.env.AGENT_AUTO_DISPATCH === "1" && Boolean(URL_BASE && SECRET);

const restUntil = new Map<string, number>();
const resting = (key: string) => (restUntil.get(key) ?? 0) > Date.now();
const rest = (keys: string[]) => keys.forEach((k) => restUntil.set(k, Date.now() + REST_MS));

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<{ ok: boolean; status: number; data?: T; message?: string }> {
  const res = await fetch(`${URL_BASE}/internal/agent${path}`, {
    method,
    headers: { "content-type": "application/json", "x-agent-secret": SECRET! },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => ({}))) as { data?: T; message?: string };
  return { ok: res.ok, status: res.status, data: json.data, message: json.message };
}

type Sent = { status: string; orderIds: string[] };

export async function dispatchPass(): Promise<{ sent: number; grouped: number }> {
  for (const [k, t] of restUntil) if (t <= Date.now()) restUntil.delete(k);
  if (nextOn()) {
    try {
      await nextPass(call);
    } catch (err) {
      console.log(`⚠️  Chưa xem được lượt bị từ chối (${(err as Error).message}).`);
    }
  }
  const r = await call<Queue>("GET", "/queue");
  if (!r.ok || !r.data) throw new Error(`máy chủ trả ${r.status} ${r.message ?? ""}`);
  const q = {
    ...r.data,
    parcels: r.data.parcels.filter((p) => !resting(p.orderId)),
    waiting: r.data.waiting.filter((w) => !resting(w.dispatchId)),
  };
  const done = { sent: 0, grouped: 0 };

  if (plannerOn()) {
    try {
      const p = await plannedPass(resting);
      done.sent += p.sent;
      rest(p.refused);
      // Máy chủ không tính được cho những kiện này: vẫn giao theo cách cũ.
      q.parcels = q.parcels.filter((x) => p.oldWay.includes(x.orderId));
    } catch (err) {
      console.log(`⚠️  Chưa lấy được phương án (${(err as Error).message}). Lần này giao theo cách cũ.`);
    }
  }

  for (const s of planSends(q, GROUP_KM).slice(0, MAX_PER_PASS)) {
    const res = await call<Sent>("POST", "/dispatches", s);
    if (res.ok) {
      done.sent++;
      console.log(`🚚 Tự giao ${s.orderIds.length} kiện: ${res.data?.status === "waiting" ? "chưa có ai nhận được, đang chờ" : "đang mời người chở"}. ${s.detail}`);
    } else {
      rest(s.orderIds);
      console.log(`⚠️  Chưa tự giao được ${s.orderIds.length} kiện: ${res.status} ${res.message ?? ""}. Thử lại sau 10 phút.`);
    }
  }
  for (const g of planGroups(q, GROUP_KM)) {
    const res = await call<Sent>("POST", "/dispatches/group", g);
    if (res.ok) {
      done.grouped++;
      console.log(`📦 ${g.detail}`);
    } else if (res.status !== 429 && res.status !== 409) {
      // 409/429 là chuyện thường (chưa ai đủ chỗ, vừa gom xong): lần sau xem lại.
      rest(g.dispatchIds);
      console.log(`⚠️  Chưa gom được: ${res.status} ${res.message ?? ""}`);
    }
  }
  return done;
}

export async function autoDispatchLoop(stopped: () => boolean): Promise<void> {
  console.log(`🚚 TỰ GIAO đang bật: xem hàng chờ mỗi ${EVERY_SEC} giây, gom trong ${GROUP_KM} km.`);
  while (!stopped()) {
    try {
      await dispatchPass();
    } catch (err) {
      console.log(`⚠️  Tự giao: lần này lỗi (${(err as Error).message}). Thử lại ở lần sau.`);
    }
    for (let s = 0; s < EVERY_SEC && !stopped(); s++) await new Promise((r) => setTimeout(r, 1000));
  }
}
