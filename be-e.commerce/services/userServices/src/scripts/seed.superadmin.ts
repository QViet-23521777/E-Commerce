import "dotenv/config";
import bcrypt from "bcrypt";
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "../db/client";
import { runMigrations } from "../db/migrate";
import { users } from "../db/schema";
import { getRoleId } from "../services/role.services";
import { normalizeEmail } from "../services/userServices";

const SUPERADMIN_EMAIL = "hoangquocviet123457@gmail.com";

/**
 * Create the superadmin once. Never logs ADMIN_PASSWORD (the Mongo script
 * printed it). "Already exists" is checked before the password, as before.
 */
export const seedSuperAdmin = async (): Promise<"created" | "exists"> => {
  const roleId = await getRoleId("superadmin");
  if (!roleId) throw new Error("Superadmin role not found");

  const email = normalizeEmail(SUPERADMIN_EMAIL);
  const [existing] = await getDb().select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing) return "exists";

  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword) throw new Error("ADMIN_PASSWORD is not set in .env");

  // was User.create({ … })
  await getDb()
    .insert(users)
    .values({
      name: "super admin",
      email,
      password: await bcrypt.hash(adminPassword, 10),
      roleId,
      isActive: true,
      isVerified: true,
    });
  return "created";
};

if (require.main === module) {
  runMigrations()
    .then(seedSuperAdmin)
    .then((result) => console.log(result === "created" ? "Superadmin created!" : "Superadmin already exists"))
    .catch((err) => {
      console.error("Error:", err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(closeDb);
}
