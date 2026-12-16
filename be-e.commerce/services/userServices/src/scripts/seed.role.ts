import "dotenv/config";
import { sql } from "drizzle-orm";
import { closeDb, getDb } from "../db/client";
import { runMigrations } from "../db/migrate";
import { RoleName, roles } from "../db/schema";

const ROLES: { name: RoleName; description: string }[] = [
  { name: "user", description: "Người mua hàng" },
  { name: "seller", description: "Người bán hàng" },
  { name: "admin", description: "Quản trị viên" },
  { name: "superadmin", description: "Siêu quản trị viên" },
  { name: "hub_staff", description: "Nhân viên kho" },
  { name: "shipper", description: "Nhân viên giao hàng" },
];

/**
 * Upsert the six roles by name (was Role.deleteMany + insertMany, which
 * orphaned every user's roleId). Ids stay stable across re-runs.
 */
export const seedRoles = async (): Promise<void> => {
  await getDb()
    .insert(roles)
    .values(ROLES)
    .onConflictDoUpdate({
      target: roles.name,
      set: { description: sql.raw(`excluded."description"`), updatedAt: sql`now()` },
    });
};

if (require.main === module) {
  runMigrations()
    .then(seedRoles)
    .then(() => console.log("Roles created:", ROLES.map((r) => r.name)))
    .catch((err) => {
      console.error("Seed error:", err);
      process.exitCode = 1;
    })
    .finally(closeDb);
}
