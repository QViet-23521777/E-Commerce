import { test } from "node:test";
import assert from "node:assert/strict";
import { filterAccounts, type AccountTab } from "../lib/accountTabs.ts";
import type { Account, AccountRole } from "../lib/accounts.ts";

const ROLES: AccountRole[] = ["user", "seller", "hub_staff", "shipper", "admin", "superadmin"];

const list: Account[] = ROLES.map((role) => ({
  id: `id-${role}`,
  name: role,
  email: `${role}@x.vn`,
  role,
  isActive: true,
  isVerified: true,
  twoFactorEnabled: false,
  createdAt: "2026-01-01T00:00:00Z",
}));

const rolesOf = (tab: AccountTab) => filterAccounts(list, tab).map((a) => a.role);

test("each tab keeps only its roles", () => {
  assert.deepEqual(rolesOf("buyers"), ["user"]);
  assert.deepEqual(rolesOf("sellers"), ["seller"]);
  assert.deepEqual(rolesOf("staff"), ["hub_staff", "shipper"]);
  assert.deepEqual(rolesOf("admins"), ["admin", "superadmin"]);
});

test("the all tab returns every account", () => {
  assert.deepEqual(rolesOf("all"), ROLES);
});
