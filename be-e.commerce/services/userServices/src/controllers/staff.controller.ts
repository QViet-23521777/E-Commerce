import { Context } from "hono";
import type { StaffRole } from "../services/role.services";
import { staffLogin, staffRefresh } from "../services/staff.services";
import { changePasswordByUserId, logoutUser } from "../services/userServices";

const HTTP_STATUS: Record<string, number> = {
  INVALID_CREDENTIALS: 401,
  INVALID_TOKEN: 401,
  TOKEN_EXPIRED: 401,
  WRONG_PORTAL: 403,
  ACCOUNT_DISABLED: 403,
  USER_NOT_FOUND: 404,
  OLD_PASSWORD_INCORRECT: 400,
  PASSWORD_SAME_AS_OLD: 400,
};

const handleError = (c: Context, error: unknown) => {
  const message = error instanceof Error ? error.message : "SERVER_ERROR";
  return c.json({ success: false, message }, (HTTP_STATUS[message] ?? 500) as any);
};

const roleOf = (c: Context) => c.get("staffRole") as StaffRole;
const userIdOf = (c: Context) => (c.get("user") as { id: string }).id;
const body = (c: Context): Promise<Record<string, unknown>> =>
  c.req.json().then((b) => (b && typeof b === "object" ? b : {}), () => ({}));

export const login = async (c: Context) => {
  try {
    const { email, password } = await body(c);
    const { user, tokens } = await staffLogin(roleOf(c), email as string, password as string);
    return c.json({
      success: true,
      data: { id: user.id, name: user.name, email: user.email, role: roleOf(c) },
      tokens,
    });
  } catch (error) {
    return handleError(c, error);
  }
};

export const refreshToken = async (c: Context) => {
  try {
    const { refreshToken } = await body(c);
    if (typeof refreshToken !== "string" || !refreshToken) {
      return c.json({ success: false, message: "Refresh token is required" }, 400);
    }
    return c.json({ success: true, data: await staffRefresh(roleOf(c), refreshToken) });
  } catch (error) {
    return handleError(c, error);
  }
};

export const logout = async (c: Context) => {
  try {
    await logoutUser(userIdOf(c));
    return c.json({ success: true, message: "Logged out" });
  } catch (error) {
    return handleError(c, error);
  }
};

export const changePassword = async (c: Context) => {
  try {
    const { oldPassword, newPassword, logoutOtherDevices } = await body(c);
    if (typeof newPassword !== "string" || newPassword.length < 8) {
      return c.json({ success: false, message: "Password must be at least 8 characters long" }, 400);
    }
    const tokens = await changePasswordByUserId(
      userIdOf(c),
      String(oldPassword ?? ""),
      newPassword,
      logoutOtherDevices === true,
    );
    return c.json({ success: true, message: "Password changed", ...(tokens && { tokens }) });
  } catch (error) {
    return handleError(c, error);
  }
};
