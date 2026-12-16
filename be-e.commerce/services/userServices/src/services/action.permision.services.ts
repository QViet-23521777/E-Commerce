import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { guardDb, isUuid } from "../db/pgErrors";
import { rolePermissions, users } from "../db/schema";

/**
 * Does the user's role grant `action`? (B3: the Mongo version looked up a
 * non-existent `action` field and always threw PERMISSION_NOT_FOUND.)
 * Was User.findById → Role.findById → Permission.findOne({ roleId, action }).
 */
export const checkPermission = guardDb(async (userId: string, action: string) => {
  if (!isUuid(userId)) throw new Error("USER_NOT_FOUND");
  // A non-string or NUL-containing action can't be a permission (and NUL makes
  // Postgres throw) — match nothing so the answer is "denied", not a 500.
  const code = typeof action === "string" && !action.includes("\u0000") ? action : "";
  const [user] = await getDb()
    .select({
      allowed: sql<boolean>`exists (
        select 1 from ${rolePermissions}
        where ${and(eq(rolePermissions.roleId, users.roleId), eq(rolePermissions.actionCode, code))}
      )`,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) throw new Error("USER_NOT_FOUND");
  return user.allowed === true;
});
