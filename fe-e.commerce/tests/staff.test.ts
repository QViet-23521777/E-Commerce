import { test } from "node:test";
import assert from "node:assert/strict";
import type { Account, AccountRole } from "../lib/accounts.ts";
import { buildStaffRows, filterStaffRows, shipperLabel, unassignedStaff, type StaffAssignment, type StaffUser } from "../lib/staff.ts";

const users: StaffUser[] = [
  { id: "u1", name: "test muab", email: "muab@test.local" },
  { id: "u2", name: "test shipper", email: "shipper@test.local" },
  { id: "u3", name: "test muaa", email: "muaa@test.local" },
];
const assignments: StaffAssignment[] = [
  { userId: "u2", role: "shipper", hubCode: "HN-CG", hubName: "Kho Cầu Giấy" },
  { userId: "u1", role: "hub_staff", hubCode: "HCM-Q7", hubName: "Kho Quận 7" },
  { userId: "gone", role: "shipper", hubCode: "HN-CG", hubName: "Kho Cầu Giấy" },
];

test("buildStaffRows joins each assignment to its account, hub staff before shippers", () => {
  const rows = buildStaffRows(assignments, users);
  assert.deepEqual(
    rows.map((r) => [r.userId, r.role, r.hubCode, r.name, r.email]),
    [
      ["u1", "hub_staff", "HCM-Q7", "test muab", "muab@test.local"],
      ["u2", "shipper", "HN-CG", "test shipper", "shipper@test.local"],
      ["gone", "shipper", "HN-CG", null, null],
    ],
  );
});

test("filterStaffRows matches name, email or hub, ignoring case and accents", () => {
  const rows = buildStaffRows(assignments, users);
  assert.deepEqual(filterStaffRows(rows, "MUAB").map((r) => r.userId), ["u1"]);
  assert.deepEqual(filterStaffRows(rows, "cau giay").map((r) => r.userId), ["u2", "gone"]);
  assert.deepEqual(filterStaffRows(rows, "  ").map((r) => r.userId), ["u1", "u2", "gone"]);
  assert.deepEqual(filterStaffRows(rows, "zzz"), []);
});

test("shipperLabel shows name and email, and a short id when the account is unknown", () => {
  assert.equal(
    shipperLabel({ userId: "01a25bf4-1b56", name: "test shipper", email: "shipper@test.local" }),
    "Test Shipper (shipper@test.local)",
  );
  assert.equal(
    shipperLabel({ userId: "548ced27-a229-4720-b533-61b4008c8115", name: null, email: null }),
    "Tài khoản 548ced27…",
  );
});

test("unassignedStaff keeps hub staff and shipper accounts that have no job yet", () => {
  const account = (id: string, role: AccountRole): Account => ({
    id,
    role,
    name: id,
    email: `${id}@test.local`,
    isActive: true,
    isVerified: true,
    twoFactorEnabled: false,
    createdAt: "2026-12-16T00:00:00Z",
  });
  const accounts = [
    account("buyer", "user"),
    account("seller", "seller"),
    account("admin", "admin"),
    account("kho", "hub_staff"),
    account("ship", "shipper"),
    account("u1", "hub_staff"),
    account("u2", "shipper"),
  ];
  assert.deepEqual(unassignedStaff(accounts, assignments).map((a) => a.id), ["kho", "ship"]);
});
