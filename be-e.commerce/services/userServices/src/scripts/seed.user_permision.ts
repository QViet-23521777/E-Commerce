import "dotenv/config";
import { inArray } from "drizzle-orm";
import { closeDb, getDb } from "../db/client";
import { runMigrations } from "../db/migrate";
import { rolePermissions } from "../db/schema";
import { getRoleId } from "../services/role.services";

// Same codes and names as the old Mongo seed, kept as parallel lists so the
// pairing (code i ↔ name i) is exactly the old one.
const SELLER_CODES = [
  "payment:refund",
  "product:bulk_import",
  "product:manage",
  "product:create",
  "product:update",
  "product:delete",
];
const SELLER_NAMES = [
  "Hoàn tiền",
  "Import hàng loạt",
  "Quản lý sản phẩm",
  "Tạo sản phẩm",
  "Cập nhật sản phẩm",
  "Xoá sản phẩm",
];
const ADMIN_CODES = ["report:financial", "user:ban"];
const ADMIN_NAMES = ["Xem báo cáo tài chính", "Khoá tài khoản"];

const pairs = (roleId: string, codes: string[], names: string[]) =>
  codes.map((actionCode, i) => ({ roleId, actionCode, actionName: names[i] }));

/**
 * One row per (role, action) — was one document per role holding two
 * parallel arrays, which checkPermission could never match (B3).
 */
export const seedPermissions = async (): Promise<void> => {
  const sellerId = await getRoleId("seller");
  const adminId = await getRoleId("admin");
  if (!sellerId || !adminId) {
    throw new Error("Roles not found — hãy chạy seed roles trước!");
  }
  await getDb().transaction(async (tx) => {
    // was Permission.deleteMany({})
    await tx.delete(rolePermissions).where(inArray(rolePermissions.roleId, [sellerId, adminId]));
    await tx
      .insert(rolePermissions)
      .values([
        ...pairs(sellerId, SELLER_CODES, SELLER_NAMES),
        ...pairs(adminId, ADMIN_CODES, ADMIN_NAMES),
      ]);
  });
};

if (require.main === module) {
  runMigrations()
    .then(seedPermissions)
    .then(() => console.log("Permissions created!"))
    .catch((err) => {
      console.error("Seed error:", err);
      process.exitCode = 1;
    })
    .finally(closeDb);
}
