import { eq } from "drizzle-orm";
import { Conn, getDb } from "../db/client";
import { isUuid } from "../db/pgErrors";
import { RoleName, roles } from "../db/schema";

/** Hub workers and shippers: they sign in at their own portal, never as a buyer. */
export type StaffRole = "hub_staff" | "shipper";
export const isStaffRole = (name: unknown): name is StaffRole => name === "hub_staff" || name === "shipper";

/** Id of a role by name, or null (callers throw their own message). Was Role.findOne({ name }). */
export const getRoleId = async (name: RoleName, db: Conn = getDb()): Promise<string | null> => {
  const [row] = await db.select({ id: roles.id }).from(roles).where(eq(roles.name, name)).limit(1);
  return row?.id ?? null;
};

/** Name of a role by id, or null. Was Role.findById(roleId).name. */
export const getRoleName = async (roleId: string, db: Conn = getDb()): Promise<RoleName | null> => {
  if (!isUuid(roleId)) return null;
  const [row] = await db.select({ name: roles.name }).from(roles).where(eq(roles.id, roleId)).limit(1);
  return row?.name ?? null;
};
