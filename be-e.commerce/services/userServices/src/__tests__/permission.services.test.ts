import { USER_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { RoleName, rolePermissions, roles, users } from "../db/schema";
import { seedRoles } from "../scripts/seed.role";
import { seedPermissions } from "../scripts/seed.user_permision";
import { checkPermission } from "../services/action.permision.services";

before(setupTestDb);
beforeEach(() => resetTables(...USER_TABLES));
after(teardownTestDb);

const userWithRole = async (name: RoleName, email: string) => {
  const [role] = await getDb().select().from(roles).where(eq(roles.name, name));
  const [user] = await getDb()
    .insert(users)
    .values({ name: "u", email, password: "x", roleId: role.id })
    .returning();
  return user;
};

test("seedRoles creates the six roles and is idempotent", async () => {
  await seedRoles();
  await seedRoles();
  const rows = await getDb()
    .select({ name: roles.name, description: roles.description })
    .from(roles)
    .orderBy(asc(roles.name));
  assert.deepEqual(rows, [
    { name: "admin", description: "Quản trị viên" },
    { name: "hub_staff", description: "Nhân viên kho" },
    { name: "seller", description: "Người bán hàng" },
    { name: "shipper", description: "Nhân viên giao hàng" },
    { name: "superadmin", description: "Siêu quản trị viên" },
    { name: "user", description: "Người mua hàng" },
  ]);
});

test("seedPermissions stores one row per action", async () => {
  await seedRoles();
  await seedPermissions();
  await seedPermissions();

  const rows = await getDb()
    .select({ role: roles.name, code: rolePermissions.actionCode, name: rolePermissions.actionName })
    .from(rolePermissions)
    .innerJoin(roles, eq(roles.id, rolePermissions.roleId));
  assert.equal(rows.length, 8);
  assert.equal(rows.filter((r) => r.role === "seller").length, 6);
  assert.equal(rows.filter((r) => r.role === "admin").length, 2);
  const byCode = Object.fromEntries(rows.map((r) => [r.code, r.name]));
  assert.equal(byCode["product:create"], "Tạo sản phẩm");
  assert.equal(byCode["payment:refund"], "Hoàn tiền");
  assert.equal(byCode["user:ban"], "Khoá tài khoản");
});

test("seedPermissions refuses to run without roles", async () => {
  await assert.rejects(seedPermissions(), { message: "Roles not found — hãy chạy seed roles trước!" });
});

test("checkPermission grants and denies by role", async () => {
  await seedRoles();
  await seedPermissions();
  const seller = await userWithRole("seller", "s@b.c");
  const buyer = await userWithRole("user", "u@b.c");

  assert.equal(await checkPermission(seller.id, "product:create"), true);
  assert.equal(await checkPermission(seller.id, "user:ban"), false);
  assert.equal(await checkPermission(buyer.id, "product:create"), false);
});

test("checkPermission denies an action Postgres cannot store", async () => {
  await seedRoles();
  await seedPermissions();
  const seller = await userWithRole("seller", "nul@b.c");
  assert.equal(await checkPermission(seller.id, "product:\u0000create"), false);
  assert.equal(await checkPermission(seller.id, 5 as any), false);
});

test("checkPermission guards the user id", async () => {
  await seedRoles();
  await assert.rejects(checkPermission("65f0a1b2c3d4e5f6a7b8c9d0", "product:create"), {
    message: "USER_NOT_FOUND",
  });
  await assert.rejects(checkPermission(randomUUID(), "product:create"), { message: "USER_NOT_FOUND" });
});
