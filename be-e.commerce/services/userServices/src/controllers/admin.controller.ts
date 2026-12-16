import {
  createAdmin,
  verifyAdmin,
  banUser,
  unbanUser,
  listUsers,
  adminLogin,
  adminSecondFactorAuth,
  getAdminStats,
  ADMIN_OTP_TTL_MINUTES,
  createStaffAccount,
} from "../services/admin.services";
import { isStaffRole } from "../services/role.services";
import { Context } from "hono";
import { mailClient } from "../utils/mailClient";

const ADMIN_HTTP_STATUS: Record<string, number> = {
  INVALID_CREDENTIALS: 401,
  NOT_AN_ADMIN: 403,
  USER_NOT_FOUND: 404,
  OTP_REQUIRED: 400,
  INVALID_OTP: 400,
  OTP_EXPIRED: 401,
  OTP_ATTEMPTS_EXCEEDED: 429,
};

function handleAdminError(c: Context, error: unknown) {
  const message = error instanceof Error ? error.message : "SERVER_ERROR";
  const status = ADMIN_HTTP_STATUS[message] ?? 400;
  return c.json({ success: false, message }, status as any);
}

export const createAdminController = async (c: Context) => {
  try {
    const { name, email, superAdminId } = await c.req.json();
    const ip =
      c.req.header("x-forwarded-for")?.split(",")[0].trim() ||
      c.env?.remoteAddr ||
      "";
    const { adminInvite, token } = await createAdmin(
      name,
      email,
      ip,
      superAdminId,
    );
    console.log("Admin invite created:", adminInvite);
    const sendAdminInviteEmail =
      await mailClient.sendAdminAccountVerificationEmail(
        email,
        token,
        adminInvite.expiredAt?.toDateString() || "",
      );
    console.log("Admin invite email sent:", sendAdminInviteEmail);
    return c.json(
      { success: true, data: { adminInvite, token }, sendAdminInviteEmail },
      201,
    );
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400);
  }
};

export const verifyAdminController = async (c: Context) => {
  try {
    const { email, token, password } = await c.req.json();
    const result = await verifyAdmin(email, token, password);
    return c.json({ success: true, data: result }, 200);
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400);
  }
};

export const banUserController = async (c: Context) => {
  try {
    const { userId } = await c.req.json();
    const adminId = c.req.header("x-user-id");
    if (!adminId) {
      return c.json({ success: false, message: "Unauthorized" }, 401);
    }
    await banUser(adminId, userId);
    return c.json({ success: true, message: "User banned successfully" }, 200);
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400);
  }
};

export const unbanUserController = async (c: Context) => {
  try {
    const { userId } = await c.req.json();
    const adminId = c.req.header("x-user-id");
    if (!adminId) {
      return c.json({ success: false, message: "Unauthorized" }, 401);
    }
    await unbanUser(adminId, userId);
    return c.json(
      { success: true, message: "User reactivated successfully" },
      200,
    );
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400);
  }
};

export const listUsersController = async (c: Context) => {
  try {
    const users = await listUsers();
    return c.json({ success: true, data: users }, 200);
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 500);
  }
};

export const adminLoginController = async (c: Context) => {
  try {
    const { email, password } = await c.req.json();
    const { user, otp, twoFactorEnabled, role } = await adminLogin(
      email,
      password,
    );
    // Admins always go through the OTP step; tokens come from second-factor-auth.
    if (otp) {
      mailClient
        .sendLoginEmail(
          user.email,
          user.name,
          otp,
          new Date(Date.now() + ADMIN_OTP_TTL_MINUTES * 60_000).toISOString(),
        )
        .catch(() => {});
    }
    return c.json(
      {
        success: true,
        message: "OTP sent to admin email",
        data: {
          id: user.id,
          name: user.name,
          email: user.email,
          role,
          twoFactorEnabled,
        },
      },
      200,
    );
  } catch (error) {
    return handleAdminError(c, error);
  }
};

// Admin dashboard stats sourced from the user collection: total user count and a
// 6-month signup trend. Product/feedback counts live in their own services and
// are fetched separately by the dashboard.
export const getAdminStatsController = async (c: Context) => {
  try {
    const { totalUsers, monthlySignups } = await getAdminStats();
    return c.json({ success: true, data: { totalUsers, monthlySignups } });
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 500);
  }
};

export const adminSecondFactorAuthController = async (c: Context) => {
  try {
    const { userId, otp } = await c.req.json();
    const { user, tokens, role } = await adminSecondFactorAuth(userId, otp);
    return c.json(
      {
        success: true,
        message: "Admin 2FA successful",
        data: { id: user.id, name: user.name, email: user.email, role },
        tokens,
      },
      200,
    );
  } catch (error) {
    return handleAdminError(c, error);
  }
};

export const createStaffAccountController = async (c: Context) => {
  try {
    const { name, email, password, role } = await c.req.json();
    if (!isStaffRole(role)) {
      return c.json({ success: false, message: "Vai trò nhân sự không hợp lệ" }, 400);
    }
    const data = await createStaffAccount({ name, email, password, role });
    return c.json({ success: true, data }, 201);
  } catch (error: any) {
    if (error?.message === "EMAIL_EXISTS") {
      return c.json({ success: false, message: "Email đã được dùng cho tài khoản khác" }, 409);
    }
    return c.json({ success: false, message: error?.message ?? "Internal error" }, 500);
  }
};
