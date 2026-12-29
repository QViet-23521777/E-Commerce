// DỮ LIỆU GIẢ, mô phỏng đúng các bảng thật trong database `tracking`
// (hubs, shippers, dispatches, dispatch_offers). Không đụng vào database thật.
//
// Khi có DATABASE_URL, db.ts XOÁ dữ liệu giả trong các mảng dưới đây và nạp dữ liệu
// đọc từ database vào. Công cụ, phần soát lại và agent không cần sửa gì.

/** "Bây giờ" cố định, để lần chạy nào cũng ra cùng kết quả. db.ts đặt lại thành giờ thật. */
export const NOW = new Date("2026-12-22T14:00:00+07:00");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

/** lat/lng: toạ độ kho, có khi đọc từ database (dùng để tính khoảng cách). */
export type Hub = { id?: string; code: string; name: string; lat?: number; lng?: number };

export const hubs: Hub[] = [
  { code: "HCM-Q7", name: "Kho Quận 7" },
  { code: "DNAI", name: "Kho Đồng Nai" },
  { code: "HCM-TD", name: "Kho Thủ Đức" },
];

// Giống bảng `shippers`. held = số kiện đang giữ chưa xong.
// loadBase = số kiện ngay sau lần nhận gần nhất (dùng để tính "rảnh" ở mức 10%).
export type Driver = {
  userId: string;
  code: string;
  name: string;
  hubCode: string;
  kind: "shipper" | "truck";
  capacity: number;
  held: number;
  loadBase: number;
  onDuty: boolean;
  /** Kho đang chở hàng tới (null = không chở đi kho nào, hoặc đang giao cho khách). */
  headingTo: string | null;
  /** Khoảng cách tới kho của chính họ, km. null = không có vị trí 10 phút gần đây. */
  distanceKm: number | null;
  /** Vị trí GPS mới nhất (Redis), có khi đọc từ hệ thống. Không có = không gửi vị trí 10 phút gần đây. */
  lat?: number | null;
  lng?: number | null;
};

export const drivers: Driver[] = [
  // --- Kho Quận 7 ---
  { userId: "u-sp012", code: "SP-012", name: "Nguyễn A", hubCode: "HCM-Q7", kind: "shipper", capacity: 30, held: 0, loadBase: 0, onDuty: true, headingTo: null, distanceKm: 1.2 },
  { userId: "u-sp015", code: "SP-015", name: "Trần B", hubCode: "HCM-Q7", kind: "shipper", capacity: 30, held: 12, loadBase: 30, onDuty: true, headingTo: null, distanceKm: 4.8 },
  { userId: "u-xt003", code: "XT-003", name: "Lê C", hubCode: "HCM-Q7", kind: "truck", capacity: 300, held: 290, loadBase: 290, onDuty: true, headingTo: "DNAI", distanceKm: 0.3 },
  // --- Kho Đồng Nai ---
  { userId: "u-xt008", code: "XT-008", name: "Phạm D", hubCode: "DNAI", kind: "truck", capacity: 300, held: 40, loadBase: 220, onDuty: false, headingTo: "DNAI", distanceKm: 2.1 },
  { userId: "u-xt011", code: "XT-011", name: "Võ E", hubCode: "DNAI", kind: "truck", capacity: 300, held: 0, loadBase: 0, onDuty: false, headingTo: null, distanceKm: null },
  // Kho Đồng Nai không có shipper nào đang bật "Nhận việc".
  { userId: "u-sp031", code: "SP-031", name: "Đỗ F", hubCode: "DNAI", kind: "shipper", capacity: 30, held: 0, loadBase: 0, onDuty: false, headingTo: null, distanceKm: null },
];

// Giống bảng `dispatches` (một lượt giao việc) + số kiện trong `dispatch_items`.
export type Dispatch = {
  id: string;
  hubCode: string;
  toHubCode: string | null; // null = giao cho khách (chặng cuối)
  legKind: "pickup" | "transfer" | "last_mile";
  status: "offering" | "waiting" | "accepted" | "cancelled";
  round: number;
  size: number;
  createdAt: Date;
};

export const dispatches: Dispatch[] = [
  // Kẹt 1: 12 kiện từ Quận 7 đi Đồng Nai, chờ 25 phút.
  { id: "d-6c1a", hubCode: "HCM-Q7", toHubCode: "DNAI", legKind: "transfer", status: "waiting", round: 1, size: 12, createdAt: minutesAgo(25) },
  // Kẹt 2: chặng cuối ở Đồng Nai, chờ 40 phút.
  { id: "d-cb58", hubCode: "DNAI", toHubCode: null, legKind: "last_mile", status: "waiting", round: 1, size: 3, createdAt: minutesAgo(40) },
  // Bình thường: vừa tạo 2 phút, đang hỏi người. Không tính là kẹt.
  { id: "d-91f0", hubCode: "HCM-TD", toHubCode: "HCM-Q7", legKind: "transfer", status: "offering", round: 1, size: 5, createdAt: minutesAgo(2) },
];

// Giống bảng `dispatch_offers`: ai đã được hỏi và trả lời thế nào.
export type Offer = {
  dispatchId: string;
  driverId: string;
  wasBusy: boolean;
  status: "open" | "accepted" | "declined" | "expired" | "cancelled";
  createdAt: Date;
};

export const offers: Offer[] = [
  { dispatchId: "d-6c1a", driverId: "u-sp012", wasBusy: false, status: "declined", createdAt: minutesAgo(25) },
  { dispatchId: "d-6c1a", driverId: "u-sp015", wasBusy: true, status: "expired", createdAt: minutesAgo(24) },
];
