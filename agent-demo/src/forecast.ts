// AGENT DỰ BÁO THIẾU NGƯỜI. So số kiện mỗi kho cần chở trong 24 giờ tới với sức chở còn trống.
// Thiếu thì mời người của kho đang nghỉ trước; không ai bật nhận việc mới báo kho.
// Bật bằng AGENT_FORECAST=1. Giờ cao điểm là phần riêng, bật thêm bằng AGENT_PEAK_HOURS=1.
// Chỉ tính bằng luật cố định, không gọi AI. Máy chủ tính lại, và mỗi kho chỉ được báo một lần trong 3 giờ.

const URL_BASE = process.env.TRACKING_AGENT_URL;
const SECRET = process.env.AGENT_SECRET;

export type History = { days: number; span: number; total: number; byHour: number[] };
export type HubForecast = {
  hubId: string;
  hubName: string;
  toBuyer: number;
  onward: number;
  pickup: number;
  shipperRoom: number;
  truckRoom: number;
  lacks: "shipper" | "driver" | null;
  history: History | null;
};

/** Ít hơn mức này thì số trung bình chưa đáng tin. */
const MIN_DAYS = 14;
const MIN_PARCELS = 200;
const PEAK_HOURS = 3;
const PEAK_TIMES = 1.5;
/** Giới hạn của máy chủ. */
const MAX_EXPECTED = 1000;

export const forecastOn = (): boolean => process.env.AGENT_FORECAST === "1" && Boolean(URL_BASE && SECRET);
export const peakOn = (): boolean => process.env.AGENT_PEAK_HOURS === "1";

/** Số kiện dự kiến có thêm trong 3 giờ tới, hoặc 0 nếu không phải giờ cao điểm hay chưa đủ dữ liệu. */
export const expectedSoon = (h: History | null, hour: number): number => {
  if (!h || h.days < MIN_DAYS || h.total < MIN_PARCELS) return 0;
  let soon = 0;
  for (let i = 1; i <= PEAK_HOURS; i++) soon += h.byHour[(hour + i) % 24];
  if (soon / PEAK_HOURS < (h.total / 24) * PEAK_TIMES) return 0;
  return Math.min(MAX_EXPECTED, Math.ceil(soon / h.span));
};

/** Những kho cần báo. */
export const planForecast = (hubs: HubForecast[], hour: number, peak: boolean): { hubId: string; expected: number }[] =>
  hubs.flatMap((h) => {
    const expected = peak ? expectedSoon(h.history, hour) : 0;
    const short = h.lacks !== null || h.toBuyer + h.onward + h.pickup + expected > h.shipperRoom + h.truckRoom;
    return short ? [{ hubId: h.hubId, expected }] : [];
  });

async function call<T>(method: "GET" | "POST", body?: unknown, path = ""): Promise<T> {
  const res = await fetch(`${URL_BASE}/internal/agent/forecast${path}`, {
    method,
    headers: { "content-type": "application/json", "x-agent-secret": SECRET! },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => ({}))) as { data?: T; message?: string };
  if (!res.ok || json.data === undefined) throw new Error(`máy chủ trả ${res.status} ${json.message ?? ""}`);
  return json.data;
}

/** Một lần kiểm tra; lỗi thì in ra và đợi lần sau. Trả về số kho đã báo. */
export async function forecastPass(): Promise<number> {
  let told = 0;
  try {
    const { hour, hubs } = await call<{ hour: number; hubs: HubForecast[] }>("GET");
    for (const p of planForecast(hubs, hour, peakOn())) {
      const name = hubs.find((h) => h.hubId === p.hubId)?.hubName;
      const help = await call<{ asked: number; waiting: boolean }>("POST", p, "/ask");
      if (help.asked > 0) console.log(`👥 ${name} sắp thiếu người: đã mời ${help.asked} người đang nghỉ.`);
      if (help.waiting) continue; // chờ họ trả lời đã
      if (!(await call<{ told: boolean }>("POST", p)).told) continue;
      told++;
      const extra = p.expected > 0 ? `, dự kiến thêm ${p.expected} kiện` : "";
      console.log(`👥 Đã báo ${name} sắp thiếu người chở${extra}.`);
    }
    if (told === 0) console.log("👥 Không có kho nào cần báo thêm về thiếu người.");
  } catch (err) {
    console.log(`⚠️  Dự báo thiếu người: lần này lỗi (${(err as Error).message}). Thử lại ở lần sau.`);
  }
  return told;
}
