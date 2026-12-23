// Pure account-tab helpers. Kept out of lib/accounts.ts' import chain (api, auth)
// so node --test can load them; lib/accounts.ts re-exports everything here.

import type { Account, AccountRole } from "./accounts";

export type AccountTab = "all" | "buyers" | "sellers" | "staff" | "admins";

export const isStaffRole = (r: AccountRole) => r === "hub_staff" || r === "shipper";
export const isAdminRole = (r: AccountRole) => r === "admin" || r === "superadmin";

/** Filter by tab only; the page applies the keyword search on top. */
export function filterAccounts(list: Account[], tab: AccountTab): Account[] {
  switch (tab) {
    case "buyers":
      return list.filter((a) => a.role === "user");
    case "sellers":
      return list.filter((a) => a.role === "seller");
    case "staff":
      return list.filter((a) => isStaffRole(a.role));
    case "admins":
      return list.filter((a) => isAdminRole(a.role));
    default:
      return list;
  }
}
