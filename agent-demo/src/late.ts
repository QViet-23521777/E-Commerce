// AGENT ĐƠN GIAO MUỘN. Tìm kiện đã qua ngày hẹn với người mua, báo đúng kho đang phụ trách
// và ghi rõ nên làm gì. Lời khuyên theo luật cố định, không gọi AI.
// Bật bằng AGENT_LATE_ORDERS=1. Máy chủ kiểm tra lại, và mỗi kiện chỉ báo một kho một lần trong 24 giờ.

const URL_BASE = process.env.TRACKING_AGENT_URL;
const SECRET = process.env.AGENT_SECRET;

export type LateParcel = {
  orderId: string;
  hubId: string;
  status: string;
  daysLate: number;
  mode: string;
  attempts: number;
  driverCode: string | null;
  driverDone: boolean;
  dispatch: "offering" | "waiting" | null;
};
export type LateNote = { hubId: string; orderIds: string[]; detail: string };

/** Máy chủ nhận tối đa 100 kiện và 2000 ký tự mỗi lần; kho đọc 15 dòng là đủ. */
const MAX_PER_NOTE = 100;
const MAX_LINES = 15;

export const lateOn = (): boolean => process.env.AGENT_LATE_ORDERS === "1" && Boolean(URL_BASE && SECRET);

/** Giống mã rút gọn trên trang kho. */
const shortId = (id: string) => `#${id.slice(-8)}`;

/** Kiện đang ở đâu và kho nên làm gì. */
export const adviceFor = (p: LateParcel): string => {
  const who = p.driverCode ?? "người chở";
  if (p.status === "in_customs") return "đang chờ thông quan. Hỏi hải quan xem còn thiếu gì.";
  if (p.status === "out_for_delivery") return `${who} đang giao. Gọi hỏi có vướng gì không.`;
  const moving = p.status === "picked_up" || p.status === "in_transit";
  if (moving && p.driverDone) return `${who} báo đã tới kho nhưng kho chưa quét. Tìm kiện và quét nhận.`;
  if (moving) return p.driverCode ? `${who} đang chở tới kho. Gọi hỏi khi nào tới.` : "đang trên đường tới kho. Hỏi bên vận chuyển khi nào tới.";
  const where = p.status === "created" ? "chưa lấy khỏi shop" : "còn ở kho";
  if (p.mode === "air" || p.mode === "sea") return `${where}, chờ chuyến ${p.mode === "air" ? "bay" : "tàu"}. Xếp vào chuyến sớm nhất.`;
  if (p.driverCode) return `${where}, ${who} đã nhận. Nhắc người này tới lấy.`;
  if (p.dispatch === "waiting") return `${where}, chưa ai nhận chở. Gọi người đang nghỉ bật "Nhận việc".`;
  if (p.dispatch === "offering") return `${where}, đang mời người chở.`;
  if (p.attempts > 0) return `${where}, đã giao không được ${p.attempts} lần. Hẹn lại người nhận rồi giao lại.`;
  return `${where}, chưa có người chở. Bấm giao đơn.`;
};

/** Mỗi kho một lời báo, kiện muộn nhất đứng đầu. */
export const planLate = (parcels: LateParcel[]): LateNote[] => {
  const byHub = new Map<string, LateParcel[]>();
  for (const p of parcels) byHub.set(p.hubId, [...(byHub.get(p.hubId) ?? []), p]);
  return [...byHub].map(([hubId, all]) => {
    const mine = [...all].sort((a, b) => b.daysLate - a.daysLate).slice(0, MAX_PER_NOTE);
    const lines = mine.slice(0, MAX_LINES).map((p) => `${shortId(p.orderId)} muộn ${p.daysLate} ngày: ${adviceFor(p)}`);
    if (mine.length > MAX_LINES) lines.push(`Và ${mine.length - MAX_LINES} kiện nữa, xem nhãn "Muộn" trong danh sách kiện.`);
    return { hubId, orderIds: mine.map((p) => p.orderId), detail: lines.join("\n") };
  });
};

async function call<T>(method: "GET" | "POST", body?: unknown): Promise<T> {
  const res = await fetch(`${URL_BASE}/internal/agent/late`, {
    method,
    headers: { "content-type": "application/json", "x-agent-secret": SECRET! },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => ({}))) as { data?: T; message?: string };
  if (!res.ok || json.data === undefined) throw new Error(`máy chủ trả ${res.status} ${json.message ?? ""}`);
  return json.data;
}

/** Một lần kiểm tra; lỗi thì in ra và đợi lần sau. Trả về số kiện đã báo. */
export async function latePass(): Promise<number> {
  let told = 0;
  try {
    for (const note of planLate(await call<LateParcel[]>("GET"))) {
      const done = await call<{ told: string[] }>("POST", note);
      told += done.told.length;
      if (done.told.length > 0) console.log(`⏰ Đã báo kho ${done.told.length} kiện giao muộn:\n${note.detail}`);
    }
    if (told === 0) console.log("⏰ Không có kiện muộn nào cần báo thêm.");
  } catch (err) {
    console.log(`⚠️  Đơn giao muộn: lần này lỗi (${(err as Error).message}). Thử lại ở lần sau.`);
  }
  return told;
}
