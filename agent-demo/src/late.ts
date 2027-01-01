// AGENT ĐƠN GIAO MUỘN. Tìm kiện đã qua ngày hẹn với người mua. Ai đang giữ kiện thì nhắc người đó trước;
// không có ai để nhắc, hoặc nhắc rồi vẫn chưa xong, mới báo kho đang phụ trách và ghi rõ nên làm gì. Không gọi AI.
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
  driverToldAt?: string | null;
  /** Số phút người chở cần để đưa kiện tới nơi: lúc được nhắc, và bây giờ. */
  driverToldMin?: number | null;
  driverMin?: number | null;
  dispatch: "offering" | "waiting" | null;
};
export type LateNote = { hubId: string; orderIds: string[]; detail: string };

/** Không tính được người chở cần bao lâu thì chờ chừng này phút. */
const UNKNOWN_MIN = 120;
/** Thời gian chuẩn bị, và phần dư cho kẹt xe, khách ra chậm. */
const READY_MIN = 15;
const SLACK = 1.3;
/** Dù xa mấy cũng không im lặng lâu hơn mức này. */
const MAX_WAIT_MIN = 20 * 60;

/**
 * Người chở đã được nhắc thì chờ bao nhiêu phút mới báo kho: theo quãng đường và số điểm họ phải ghé trước.
 * Tới hạn mà họ đã đi được quá nửa đường thì chờ gấp đôi; đứng yên hay đi xa hơn thì không.
 */
export const waitFor = (p: Pick<LateParcel, "driverToldMin" | "driverMin">): number => {
  const first = p.driverToldMin ?? null;
  const wait = first === null ? UNKNOWN_MIN : READY_MIN + first * SLACK;
  const coming = first !== null && typeof p.driverMin === "number" && p.driverMin <= first / 2;
  return Math.min(MAX_WAIT_MIN, coming ? wait * 2 : wait);
};
/** Kiện chưa giao cho ai: agent tự giao có chừng này thời gian. */
const AUTO_MS = 30 * 60_000;

/**
 * Ai lo kiện này bây giờ: nhắc người chở, báo kho, hay để yên vì việc khác đang chạy
 * (đang tìm người chở, vừa nhắc người chở, agent tự giao sắp gửi).
 */
export const turnOf = (p: LateParcel, seenMs: number, autoOn: boolean, now = Date.now()): "driver" | "hub" | "wait" => {
  if (p.status === "in_customs" || p.driverDone) return "hub";
  if (p.driverCode) return !p.driverToldAt ? "driver" : now - Date.parse(p.driverToldAt) < waitFor(p) * 60_000 ? "wait" : "hub";
  if (p.dispatch) return "wait"; // agent đơn kẹt lo, và tự nhắn kho khi hết cách
  const mayBeSent = autoOn && (p.mode === "road" || p.mode === "last_mile") && (p.status === "created" || p.status === "at_hub") && p.attempts === 0;
  return mayBeSent && seenMs < AUTO_MS ? "wait" : "hub";
};
const firstSeen = new Map<string, number>();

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
  if (p.attempts >= 3) return `${where}, đã giao không được ${p.attempts} lần. Liên hệ người nhận rồi quyết định giao tiếp hay trả hàng.`;
  if (p.attempts > 0) return `${where}, đã giao không được ${p.attempts} lần. Khách đang chọn giờ nhận lại, kho giao sớm hơn cũng được.`;
  return `${where}, chưa có người chở. Bấm giao đơn.`;
};

/** Kho cần biết người chở đã được nhắc, và còn xa không. */
const remindedText = (p: LateParcel): string =>
  p.driverToldAt && p.driverCode && !p.driverDone ? ` Đã nhắc mà chưa xong${typeof p.driverMin === "number" ? `, còn khoảng ${p.driverMin} phút đường` : ""}.` : "";

/** Mỗi kho một lời báo, kiện muộn nhất đứng đầu. */
export const planLate = (parcels: LateParcel[]): LateNote[] => {
  const byHub = new Map<string, LateParcel[]>();
  for (const p of parcels) byHub.set(p.hubId, [...(byHub.get(p.hubId) ?? []), p]);
  return [...byHub].map(([hubId, all]) => {
    const mine = [...all].sort((a, b) => b.daysLate - a.daysLate).slice(0, MAX_PER_NOTE);
    const lines = mine.slice(0, MAX_LINES).map((p) => `${shortId(p.orderId)} muộn ${p.daysLate} ngày: ${adviceFor(p)}${remindedText(p)}`);
    if (mine.length > MAX_LINES) lines.push(`Và ${mine.length - MAX_LINES} kiện nữa, xem nhãn "Muộn" trong danh sách kiện.`);
    return { hubId, orderIds: mine.map((p) => p.orderId), detail: lines.join("\n") };
  });
};

async function call<T>(method: "GET" | "POST", body?: unknown, path = ""): Promise<T> {
  const res = await fetch(`${URL_BASE}/internal/agent/late${path}`, {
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
    const all = await call<LateParcel[]>("GET");
    const now = Date.now();
    for (const id of firstSeen.keys()) if (!all.some((p) => p.orderId === id)) firstSeen.delete(id);
    for (const p of all) if (!firstSeen.has(p.orderId)) firstSeen.set(p.orderId, now);
    const autoOn = process.env.AGENT_AUTO_DISPATCH === "1";
    const of = (turn: string) => all.filter((p) => turnOf(p, now - firstSeen.get(p.orderId)!, autoOn, now) === turn);

    const toRemind = new Map<string, string[]>();
    for (const p of of("driver")) toRemind.set(p.hubId, [...(toRemind.get(p.hubId) ?? []), p.orderId]);
    for (const [hubId, ids] of toRemind) {
      const { reminded } = await call<{ reminded: string[] }>("POST", { hubId, orderIds: ids.slice(0, MAX_PER_NOTE) }, "/drivers");
      if (reminded.length > 0) console.log(`⏰ Đã nhắc người chở về ${reminded.length} kiện giao muộn.`);
    }

    for (const note of planLate(of("hub"))) {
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
