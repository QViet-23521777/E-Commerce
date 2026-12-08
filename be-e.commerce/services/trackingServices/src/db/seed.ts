import { inArray } from "drizzle-orm";
import { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema";
import { hubLinks, hubs } from "./schema";

type Db = NodePgDatabase<typeof schema>;
type HubSeed = {
  code: string;
  name: string;
  type: "pickup" | "sorting" | "delivery";
  region: "north" | "central" | "south";
  province: string;
  provinceKeys: string[];
  lat: number;
  lng: number;
};

const HANDLING = { sorting: 90, delivery: 60, pickup: 60 } as const;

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
];

// [a, b, mode, duration_min, distance_km]; each is stored in both directions.
const LINKS: [string, string, "road" | "air", number, number][] = [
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
