// PHẦN 2 CỦA AGENT: CÔNG CỤ (tools).
//
// Mỗi công cụ gồm 2 nửa:
//   1. Phần MÔ TẢ gửi cho Claude: tên, công dụng, cần tham số gì (JSON Schema).
//      Claude chỉ đọc mô tả này để quyết định có gọi hay không.
//   2. Phần CHẠY THẬT ở máy bạn: một hàm bình thường, trả về kết quả.
//      Claude không bao giờ tự chạy code. Nó chỉ "xin" gọi, chương trình của bạn chạy.
//
// Tất cả công cụ ở đây đều CHỈ ĐỌC. Agent không sửa được gì.

import type Anthropic from "@anthropic-ai/sdk";
import { NOW, dispatches, drivers, hubs, offers, type Driver } from "./data.js";

// ---------- Hàm phụ (copy luật từ trackingServices/src/dispatch/rules.ts) ----------

const FREE_RATIO = 0.1;

/** Nghỉ / Rảnh / Bận, giống driverState() trong rules.ts. */
export const driverState = (d: Driver): "nghỉ" | "rảnh" | "bận" => {
  if (d.held > 0 && (!d.onDuty || d.held > d.loadBase * FREE_RATIO)) return "bận";
  return d.onDuty ? "rảnh" : "nghỉ";
};

export const hubName = (code: string | null) =>
  code === null ? "khách hàng" : (hubs.find((h) => h.code === code)?.name ?? code);

const minutesSince = (t: Date) => Math.round((NOW.getTime() - t.getTime()) / 60_000);

// RIÊNG TƯ: chỉ gửi MÃ người chở cho AI, không gửi tên, biển số, số điện thoại.
// AI chỉ cần biết "XT-008 còn 260 chỗ" để suy luận, không cần biết người đó là ai.
// Tên thật được code gắn lại khi hiện cho kho (hàm withNames trong checks.ts).
/** Khoảng cách đường chim bay (km) từ vị trí GPS của người chở tới một kho. */
export const kmTo = (d: Driver, hubCode: string | null | undefined): number | null => {
  const hub = hubs.find((h) => h.code === hubCode);
  if (d.lat == null || d.lng == null || hub?.lat == null || hub.lng == null) {
    // Dữ liệu giả không có toạ độ: dùng khoảng cách ghi sẵn (tới kho của chính họ).
    return hubCode === d.hubCode ? d.distanceKm : null;
  }
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(hub.lat - d.lat);
  const dLng = rad(hub.lng - d.lng);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(d.lat)) * Math.cos(rad(hub.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(a)) * 10) / 10;
};

const describeDriver = (d: Driver, nearHub?: string) => ({
  ma: d.code,
  loai: d.kind === "truck" ? "xe hàng" : "shipper",
  kho_truc_thuoc: hubName(d.hubCode),
  trang_thai: driverState(d),
  bat_nhan_viec: d.onDuty,
  dang_giu: `${d.held}/${d.capacity} kiện`,
  cho_trong: d.capacity - d.held,
  dang_cho_toi: d.headingTo ? hubName(d.headingTo) : null,
  // null = không gửi vị trí trong 10 phút gần đây (thường là đang tắt "Nhận việc").
  [`cach_${nearHub ?? d.hubCode}_km`]: kmTo(d, nearHub ?? d.hubCode),
});

// ---------- Phần MÔ TẢ gửi cho Claude ----------

export const toolDefinitions: Anthropic.Tool[] = [
  {
    name: "xem_luot_giao",
    description:
      "Xem chi tiết một lượt giao việc: kho giao, kho đến, loại chặng, số kiện, đã chờ bao lâu, " +
      "và lịch sử đã hỏi những ai, họ trả lời thế nào.",
    input_schema: {
      type: "object",
      properties: {
        dispatch_id: { type: "string", description: "Mã lượt giao, ví dụ d-6c1a" },
      },
      required: ["dispatch_id"],
      additionalProperties: false,
    },
  },
  {
    name: "xem_nguoi_cho_cua_kho",
    description:
      "Liệt kê người chở thuộc một kho, kèm trạng thái (rảnh/bận/nghỉ), có bật 'Nhận việc' không, " +
      "số kiện đang giữ, chỗ trống, đang chở tới đâu và cách kho bao xa (theo GPS, km).",
    input_schema: {
      type: "object",
      properties: {
        hub_code: { type: "string", description: "Mã kho, ví dụ HCM-Q7, DNAI" },
      },
      required: ["hub_code"],
      additionalProperties: false,
    },
  },
  {
    name: "xem_xe_dang_toi_kho",
    description:
      "Liệt kê mọi người chở (của bất kỳ kho nào) đang chở hàng tới một kho. Theo luật, người của " +
      "kho khác được mời chở lượt có điểm đến là đúng kho đó (trừ chặng cuối), nếu đang bật 'Nhận việc'. " +
      "Truyền thêm kho_giao để biết mỗi người cách kho giao bao xa.",
    input_schema: {
      type: "object",
      properties: {
        hub_code: { type: "string", description: "Mã kho đích, ví dụ DNAI" },
        kho_giao: { type: "string", description: "Mã kho đang giao việc, để tính khoảng cách, ví dụ HCM-Q7" },
      },
      required: ["hub_code"],
      additionalProperties: false,
    },
  },
];

// ---------- Phần CHẠY THẬT ----------

type Input = Record<string, unknown>;

const handlers: Record<string, (input: Input) => unknown> = {
  xem_luot_giao: ({ dispatch_id }) => {
    const d = dispatches.find((x) => x.id === dispatch_id);
    if (!d) return { loi: `Không có lượt ${dispatch_id}` };
    return {
      ma_luot: d.id,
      tu: hubName(d.hubCode),
      ma_kho_giao: d.hubCode,
      toi: hubName(d.toHubCode),
      ma_kho_den: d.toHubCode,
      loai_chang:
        d.legKind === "last_mile" ? "chặng cuối tới khách (chỉ shipper của kho giao)" : d.legKind,
      so_kien: d.size,
      trang_thai: d.status === "waiting" ? "đang chờ người rảnh (đã hỏi hết lượt người bận)" : d.status,
      da_cho_phut: minutesSince(d.createdAt),
      vong: d.round,
      da_hoi: offers
        .filter((o) => o.dispatchId === d.id)
        .map((o) => ({
          nguoi: drivers.find((x) => x.userId === o.driverId)?.code ?? o.driverId,
          luc_do_dang_ban: o.wasBusy,
          tra_loi: o.status,
        })),
    };
  },

  xem_nguoi_cho_cua_kho: ({ hub_code }) =>
    drivers.filter((d) => d.hubCode === hub_code).map((d) => describeDriver(d, String(hub_code))),

  xem_xe_dang_toi_kho: ({ hub_code, kho_giao }) =>
    drivers
      .filter((d) => d.headingTo === hub_code)
      .map((d) => describeDriver(d, typeof kho_giao === "string" ? kho_giao : undefined)),
};

/** Chương trình gọi hàm này khi Claude xin dùng một công cụ. Trả về chuỗi JSON. */
export const runTool = (name: string, input: unknown): { content: string; isError: boolean } => {
  const handler = handlers[name];
  if (!handler) return { content: `Không có công cụ tên ${name}`, isError: true };
  try {
    return { content: JSON.stringify(handler(input as Input), null, 2), isError: false };
  } catch (err) {
    return { content: `Lỗi khi chạy ${name}: ${String(err)}`, isError: true };
  }
};

// ---------- Phát hiện lượt kẹt: làm bằng CODE, không cần AI ----------

// Mặc định 15 phút. Khi thử có thể hạ xuống: AGENT_STUCK_MIN=3 (không nhỏ hơn 1).
const stuckEnv = Number(process.env.AGENT_STUCK_MIN);
export const STUCK_AFTER_MIN = Number.isFinite(stuckEnv) && stuckEnv >= 1 ? stuckEnv : 15;

/** Lượt đang mở quá STUCK_AFTER_MIN phút mà chưa ai nhận. */
export const findStuckDispatches = () =>
  dispatches.filter(
    (d) => (d.status === "offering" || d.status === "waiting") && minutesSince(d.createdAt) >= STUCK_AFTER_MIN,
  );
