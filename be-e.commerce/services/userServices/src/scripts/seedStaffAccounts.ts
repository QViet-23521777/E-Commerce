/**
 * Sample accounts so that every hub has people: staff for the hubs that have
 * none, a truck for each hub, a shipper for each delivery hub that has none.
 * Prints who works where as JSON on stdout (everything else goes to stderr);
 * trackingServices' seedDrivers reads it and gives them their hubs:
 *
 *   set -o pipefail
 *   docker exec ecommerce-user-service node dist/scripts/seedStaffAccounts.js |
 *     docker exec -i ecommerce-tracking-service node dist/scripts/seedDrivers.js
 *
 * Safe to run again: existing accounts keep their password, name and status.
 */
import dotenv from "dotenv";
// `import "dotenv/config"` would print a banner into the JSON.
dotenv.config({ quiet: true });

import argon2 from "argon2";
import { inArray } from "drizzle-orm";
import { closeDb, getDb } from "../db/client";
import { users } from "../db/schema";
import { getRoleId } from "../services/role.services";

// Codes, names and kinds as in trackingServices' db/seed.ts.
const DELIVERY: [string, string][] = [
  ["BD", "Bình Dương"], ["BMT", "Buôn Ma Thuột"], ["CT", "Cần Thơ"], ["DN", "Đà Nẵng"], ["DNAI", "Đồng Nai"],
  ["HCM-Q7", "Quận 7"], ["HN-CG", "Cầu Giấy"], ["HP", "Hải Phòng"], ["HUE", "Huế"], ["NT", "Nha Trang"],
  ["VINH", "Vinh"], ["VT", "Vũng Tàu"],
];
const OTHER: [string, string][] = [
  ["HCM-SORT", "Thủ Đức"], ["HN-SORT", "Hà Nội"], ["DN-SORT", "phân loại Đà Nẵng"],
  ["CUS-HAN", "Nội Bài"], ["CUS-HPH", "cảng Hải Phòng"], ["CUS-SGN", "Tân Sơn Nhất"],
  ["CN-GZ", "Quảng Châu"], ["CN-SZ", "Thâm Quyến"], ["JP-TYO", "Tokyo"], ["KR-SEL", "Seoul"],
];
/** Hubs that already have real staff and a real shipper. */
const STAFFED = ["HCM-Q7", "DNAI"];

export type StaffManifestEntry = {
  userId: string;
  role: "hub_staff" | "shipper";
  kind?: "shipper" | "truck";
  hubCode: string;
};

const planned = () => {
  const all = [...DELIVERY, ...OTHER];
  const entry = (prefix: string, label: string, [hubCode, place]: [string, string]) => ({
    email: `${prefix}.${hubCode.toLowerCase()}@seed.hub`,
    name: `${label} ${place}`.toLowerCase(),
    hubCode,
  });
  return [
    ...all
      .filter(([code]) => !STAFFED.includes(code))
      .map((h) => ({ ...entry("kho", "nhân viên kho", h), role: "hub_staff" as const })),
    ...all.map((h) => ({ ...entry("xe", "xe hàng", h), role: "shipper" as const, kind: "truck" as const })),
    ...DELIVERY.filter(([code]) => !STAFFED.includes(code)).map((h) => ({
      ...entry("shipper", "shipper", h),
      role: "shipper" as const,
      kind: "shipper" as const,
    })),
  ];
};

export const seedStaffAccounts = async (): Promise<StaffManifestEntry[]> => {
  const password = process.env.SEED_STAFF_PASSWORD;
  if (!password) throw new Error("SEED_STAFF_PASSWORD is not set");
  const roleIds = { hub_staff: await getRoleId("hub_staff"), shipper: await getRoleId("shipper") };
  if (!roleIds.hub_staff || !roleIds.shipper) throw new Error("Staff roles are missing; run the migrations first");
  const hash = await argon2.hash(password);
  const plan = planned();
  const db = getDb();
  await db
    .insert(users)
    .values(
      plan.map((p) => ({
        email: p.email,
        name: p.name,
        password: hash,
        roleId: roleIds[p.role]!,
        isActive: true,
        isVerified: true,
        twoFactorEnabled: false,
      })),
    )
    .onConflictDoNothing({ target: users.email });
  const saved = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(inArray(users.email, plan.map((p) => p.email)));
  const idOf = new Map(saved.map((u) => [u.email, u.id]));
  return plan.map((p) => ({
    userId: idOf.get(p.email)!,
    role: p.role,
    ...("kind" in p ? { kind: p.kind } : {}),
    hubCode: p.hubCode,
  }));
};

if (require.main === module) {
  seedStaffAccounts()
    .then((m) => {
      console.error(`[seedStaffAccounts] ${m.length} accounts ready`);
      process.stdout.write(JSON.stringify(m));
    })
    .catch((e) => {
      console.error("[seedStaffAccounts] failed:", (e as Error).message);
      process.exitCode = 1;
    })
    .finally(closeDb);
}
