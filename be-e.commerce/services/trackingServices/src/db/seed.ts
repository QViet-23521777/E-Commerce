import { inArray } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema";
import { hubLinks, hubs } from "./schema";

type Db = NodePgDatabase<typeof schema>;
type HubSeed = {
  code: string;
  name: string;
  type: "pickup" | "sorting" | "delivery" | "customs";
  region: "north" | "central" | "south" | "intl";
  country?: string;
  province: string;
  provinceKeys: string[];
  lat: number;
  lng: number;
};

const HANDLING = { sorting: 90, delivery: 60, pickup: 60, customs: 240 } as const;

const HUBS: HubSeed[] = [
  { code: "HCM-Q7", name: "Kho Quận 7", type: "delivery", region: "south", province: "Hồ Chí Minh", provinceKeys: ["ho chi minh", "hcm", "tphcm", "sai gon", "saigon"], lat: 10.7329, lng: 106.7217 },
  { code: "HCM-SORT", name: "Trung tâm phân loại Thủ Đức", type: "sorting", region: "south", province: "Hồ Chí Minh", provinceKeys: [], lat: 10.8506, lng: 106.7719 },
  { code: "BD", name: "Kho Bình Dương", type: "delivery", region: "south", province: "Bình Dương", provinceKeys: ["binh duong", "thu dau mot"], lat: 10.9804, lng: 106.6519 },
  { code: "DNAI", name: "Kho Đồng Nai", type: "delivery", region: "south", province: "Đồng Nai", provinceKeys: ["dong nai", "bien hoa"], lat: 10.9574, lng: 106.8426 },
  { code: "VT", name: "Kho Vũng Tàu", type: "delivery", region: "south", province: "Bà Rịa - Vũng Tàu", provinceKeys: ["vung tau", "ba ria"], lat: 10.3460, lng: 107.0843 },
  { code: "CT", name: "Kho Cần Thơ", type: "delivery", region: "south", province: "Cần Thơ", provinceKeys: ["can tho"], lat: 10.0452, lng: 105.7469 },
  { code: "DN-SORT", name: "Trung tâm phân loại Đà Nẵng", type: "sorting", region: "central", province: "Đà Nẵng", provinceKeys: [], lat: 16.0544, lng: 108.1500 },
  { code: "DN", name: "Kho Đà Nẵng", type: "delivery", region: "central", province: "Đà Nẵng", provinceKeys: ["da nang"], lat: 16.0678, lng: 108.2208 },
  { code: "HUE", name: "Kho Huế", type: "delivery", region: "central", province: "Thừa Thiên Huế", provinceKeys: ["hue", "thua thien"], lat: 16.4637, lng: 107.5909 },
  { code: "NT", name: "Kho Nha Trang", type: "delivery", region: "central", province: "Khánh Hòa", provinceKeys: ["nha trang", "khanh hoa"], lat: 12.2388, lng: 109.1967 },
  { code: "BMT", name: "Kho Buôn Ma Thuột", type: "delivery", region: "central", province: "Đắk Lắk", provinceKeys: ["buon ma thuot", "dak lak"], lat: 12.6667, lng: 108.0383 },
  { code: "HN-SORT", name: "Trung tâm phân loại Hà Nội", type: "sorting", region: "north", province: "Hà Nội", provinceKeys: [], lat: 21.0285, lng: 105.9000 },
  { code: "HN-CG", name: "Kho Cầu Giấy", type: "delivery", region: "north", province: "Hà Nội", provinceKeys: ["ha noi", "hanoi", "hn"], lat: 21.0333, lng: 105.7900 },
  { code: "HP", name: "Kho Hải Phòng", type: "delivery", region: "north", province: "Hải Phòng", provinceKeys: ["hai phong"], lat: 20.8449, lng: 106.6881 },
  { code: "VINH", name: "Kho Vinh", type: "delivery", region: "north", province: "Nghệ An", provinceKeys: ["tp vinh", "thanh pho vinh", "nghe an"], lat: 18.6796, lng: 105.6813 },
  { code: "CN-GZ", name: "Kho Quảng Châu", type: "pickup", region: "intl", country: "CN", province: "Quảng Châu, Trung Quốc", provinceKeys: ["guangzhou", "quang chau trung quoc"], lat: 23.1291, lng: 113.2644 },
  { code: "CN-SZ", name: "Kho Thâm Quyến", type: "pickup", region: "intl", country: "CN", province: "Thâm Quyến, Trung Quốc", provinceKeys: ["shenzhen", "tham quyen trung quoc"], lat: 22.5431, lng: 114.0579 },
  { code: "KR-SEL", name: "Kho Seoul", type: "pickup", region: "intl", country: "KR", province: "Seoul, Hàn Quốc", provinceKeys: ["seoul"], lat: 37.5665, lng: 126.9780 },
  { code: "JP-TYO", name: "Kho Tokyo", type: "pickup", region: "intl", country: "JP", province: "Tokyo, Nhật Bản", provinceKeys: ["tokyo"], lat: 35.6762, lng: 139.6503 },
  { code: "CUS-HAN", name: "Kho ngoại quan Nội Bài", type: "customs", region: "north", province: "Hà Nội", provinceKeys: [], lat: 21.2187, lng: 105.8042 },
  { code: "CUS-SGN", name: "Kho ngoại quan Tân Sơn Nhất", type: "customs", region: "south", province: "Hồ Chí Minh", provinceKeys: [], lat: 10.8188, lng: 106.6519 },
  { code: "CUS-HPH", name: "Cảng Hải Phòng (hải quan)", type: "customs", region: "north", province: "Hải Phòng", provinceKeys: [], lat: 20.8651, lng: 106.7830 },
];

// [a, b, mode, duration_min, distance_km]; each is stored in both directions.
const LINKS: [string, string, "road" | "air" | "sea", number, number][] = [
  ["HCM-Q7", "HCM-SORT", "road", 45, 20],
  ["BD", "HCM-SORT", "road", 60, 40],
  ["DNAI", "HCM-SORT", "road", 60, 35],
  ["VT", "HCM-SORT", "road", 120, 100],
  ["CT", "HCM-SORT", "road", 210, 170],
  ["DN", "DN-SORT", "road", 30, 10],
  ["HUE", "DN-SORT", "road", 150, 100],
  ["NT", "DN-SORT", "road", 540, 520],
  ["BMT", "DN-SORT", "road", 600, 560],
  ["HN-CG", "HN-SORT", "road", 40, 20],
  ["HP", "HN-SORT", "road", 120, 120],
  ["VINH", "HN-SORT", "road", 330, 290],
  ["HCM-SORT", "DN-SORT", "road", 900, 960],
  ["DN-SORT", "HN-SORT", "road", 840, 770],
  ["HCM-SORT", "HN-SORT", "air", 130, 1160],
  ["CN-GZ", "CUS-HAN", "air", 150, 870],
  ["CN-SZ", "CUS-HPH", "sea", 2880, 900],
  ["KR-SEL", "CUS-SGN", "air", 330, 3580],
  ["JP-TYO", "CUS-HAN", "air", 330, 3670],
  ["CUS-HAN", "HN-SORT", "road", 45, 30],
  ["CUS-SGN", "HCM-SORT", "road", 30, 10],
  ["CUS-HPH", "HN-SORT", "road", 120, 110],
];

// Idempotent: safe to run on every boot.
export const seedHubs = async (db: Db): Promise<void> => {
  await db
    .insert(hubs)
    .values(HUBS.map((h) => ({ ...h, handlingMin: HANDLING[h.type] })))
    .onConflictDoNothing({ target: hubs.code });

  const rows = await db
    .select({ id: hubs.id, code: hubs.code })
    .from(hubs)
    .where(inArray(hubs.code, HUBS.map((h) => h.code)));
  const idOf = new Map(rows.map((r) => [r.code, r.id]));

  const values = LINKS.flatMap(([a, b, mode, durationMin, distanceKm]) => {
    const [from, to] = [idOf.get(a)!, idOf.get(b)!];
    return [
      { fromHubId: from, toHubId: to, mode, durationMin, distanceKm },
      { fromHubId: to, toHubId: from, mode, durationMin, distanceKm },
    ];
  });
  await db
    .insert(hubLinks)
    .values(values)
    .onConflictDoNothing({ target: [hubLinks.fromHubId, hubLinks.toHubId] });
};
