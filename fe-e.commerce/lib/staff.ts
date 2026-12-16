// Pure helpers for the admin "Nhân sự vận chuyển" table: tracking-service
// knows who works where (by user id), user-service knows names and emails.

import type { Account } from "./accounts";

export type StaffRole = "hub_staff" | "shipper";

export interface StaffAssignment {
  userId: string;
  role: StaffRole;
  hubCode: string;
  hubName: string;
}

export interface StaffUser {
  id: string;
  name: string;
  email: string;
}

export interface StaffRow extends StaffAssignment {
  /** null when the account no longer exists in user-service. */
  name: string | null;
  email: string | null;
}

export const STAFF_ROLE_LABEL: Record<StaffRole, string> = {
  hub_staff: "Nhân viên kho",
  shipper: "Shipper",
};

/** Staff accounts that work nowhere yet, whatever role their old job had. */
export function unassignedStaff(accounts: Account[], rows: StaffAssignment[]): Account[] {
  const assigned = new Set(rows.map((r) => r.userId));
  return accounts.filter((a) => (a.role === "hub_staff" || a.role === "shipper") && !assigned.has(a.id));
}

/** One row per assignment, hub staff first, then by hub code and name. */
export function buildStaffRows(assignments: StaffAssignment[], users: StaffUser[]): StaffRow[] {
  const byId = new Map(users.map((u) => [u.id, u]));
  const order = (r: StaffRole) => (r === "hub_staff" ? 0 : 1);
  return assignments
    .map((a) => {
      const u = byId.get(a.userId);
      return { ...a, name: u?.name ?? null, email: u?.email ?? null };
    })
    .sort(
      (a, b) =>
        order(a.role) - order(b.role) ||
        a.hubCode.localeCompare(b.hubCode) ||
        // Rows whose account is gone sink to the bottom of their hub.
        (a.name === null ? 1 : 0) - (b.name === null ? 1 : 0) ||
        (a.name ?? "").localeCompare(b.name ?? ""),
    );
}

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();

/** Rows whose name, email, hub code or hub name contain the query (case and accents ignored). */
export function filterStaffRows(rows: StaffRow[], query: string): StaffRow[] {
  const q = fold(query.trim());
  if (!q) return rows;
  return rows.filter((r) =>
    [r.name, r.email, r.hubCode, r.hubName].some((v) => v !== null && fold(v).includes(q)),
  );
}

export interface ShipperProfile {
  userId: string;
  name: string | null;
  email: string | null;
}

/** "Test Shipper (shipper@test.local)"; a short id when the account is unknown. */
export function shipperLabel(p: ShipperProfile): string {
  if (!p.name) return `Tài khoản ${p.userId.slice(0, 8)}…`;
  const name = p.name.replace(/(^|\s)\p{L}/gu, (m) => m.toUpperCase());
  return p.email ? `${name} (${p.email})` : name;
}
