import { apiRequest } from "./api";
import type { StaffRole } from "./staff";

export { isStaffRole, isAdminRole, filterAccounts } from "./accountTabs";
export type { AccountTab } from "./accountTabs";

// Roles as stored by the user service. "user" is a buyer in the UI.
export type AccountRole = "user" | "seller" | "admin" | "superadmin" | "hub_staff" | "shipper";

export interface Account {
  id: string;
  name: string;
  email: string;
  role: AccountRole;
  isActive: boolean;
  isVerified: boolean;
  twoFactorEnabled: boolean;
  createdAt: string;
}

export async function fetchAccounts(): Promise<Account[]> {
  const res = await apiRequest<{ success: boolean; data: Account[] }>(
    `/api/admin/users`,
  );
  return res.data ?? [];
}

// Suspend (ban) or reactivate (unban) an account. Admins/superadmins are rejected
// by the backend guard, so the UI only offers this for buyers and sellers.
export async function setAccountActive(
  userId: string,
  active: boolean,
): Promise<void> {
  await apiRequest(`/api/admin/${active ? "unban-user" : "ban-user"}`, {
    method: "POST",
    body: { userId },
  });
}

/**
 * An account for a hub worker or shipper, made by an admin: verified and with
 * 2FA off, so the person signs in at /hub/login or /shipper/login straight away. The hub job is
 * granted separately (assignHubStaff / assignShipper in lib/tracking).
 */
export async function createStaffAccount(input: {
  name: string;
  email: string;
  password: string;
  role: StaffRole;
}): Promise<{ id: string; name: string; email: string }> {
  const res = await apiRequest<{ success: boolean; data: { id: string; name: string; email: string } }>(
    `/api/admin/staff-accounts`,
    { method: "POST", body: input },
  );
  return res.data;
}
