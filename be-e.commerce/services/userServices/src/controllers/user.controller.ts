import { Context } from "hono";
import {
  registerUser,
  loginUser,
  verifyUserEmail,
  refreshUserToken,
  logoutUser,
  getUserProfile,
  getUserProfileById,
  updateUserProfile,
  deleteUserAccount,
  setRessetPasswordToken,
  verifyResetPassword,
  resetPassword,
  changeShopperPassword,
  getUserByToken,
  getUserByEmail,
  SecondFactorAuth,
  getWishlist,
  addToWishlist,
  removeFromWishlist,
  getAddresses,
  replaceAddresses,
} from "../services/userServices";
import { JwtService } from "../utils/jwtService";
import { mailClient } from "../utils/mailClient";
import { eraseHistory } from "../utils/activityClient";

const HTTP_STATUS: Record<string, number> = {
  EMAIL_EXISTS: 400,
  INVALID_CREDENTIALS: 401,
  EMAIL_NOT_VERIFIED: 401,
  ACCOUNT_DISABLED: 403,
  ADMIN_ACCOUNT: 403,
  WRONG_PORTAL: 403,
  USER_NOT_FOUND: 404,
  INVALID_TOKEN: 401,
  TOKEN_EXPIRED: 400,
  INVALID_OTP: 400,
  OTP_REQUIRED: 400,
  OTP_EXPIRED: 400,
  OTP_ATTEMPTS_EXCEEDED: 429,
  OLD_PASSWORD_INCORRECT: 400,
  PASSWORD_SAME_AS_OLD: 400,
  NEW_PASSWORD_REQUIRED: 400,
  HISTORY_NOT_ERASED: 503,
};

function handleError(c: Context, error: unknown) {
  const message = error instanceof Error ? error.message : "SERVER_ERROR";
  const status = HTTP_STATUS[message] ?? 500;
  return c.json({ success: false, message }, status as any);
}

export const register = async (c: Context) => {
  try {
    const { name, email, password } = await c.req.json();
    const { user, tokens, Token } = await registerUser({
      name,
      email,
      password,
    });

    const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:3001";
    const verifyUrl = `${FRONTEND_URL}/verify-email?token=${Token!}`;
    mailClient.sendVerifyEmail(user.email, user.name, verifyUrl).catch(() => {});

    return c.json(
      {
        success: true,
        message: "User registered successfully",
        data: {
          id: user.id,
          name: user.name,
          email: user.email,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
        tokens,
      },
      201,
    );
  } catch (error) {
    return handleError(c, error);
  }
};

export const verifyEmail = async (c: Context) => {
  try {
    const token = c.req.query("token");
    if (!token)
      return c.json({ success: false, message: "Token is required" }, 400);

    await verifyUserEmail(token);

    return c.json(
      { success: true, message: "Email verified successfully" },
      200,
    );
  } catch (error) {
    return handleError(c, error);
  }
};

export const login = async (c: Context) => {
  try {
    const { email, password } = await c.req.json();
    const { user, tokens, otp, twoFactorEnabled } = await loginUser({
      email,
      password,
    });
    if (twoFactorEnabled && otp) {
      mailClient.sendLoginEmail(
        user.email,
        user.name,
        otp,
        new Date(Date.now() + 300000).toISOString(),
      ).catch(() => {});
    }
    return c.json(
      {
        success: true,
        message: "User logged in successfully",
        data: {
          id: user.id,
          name: user.name,
          email: user.email,
          twoFactorEnabled,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
        ...(tokens && { tokens }),
      },
      200,
    );
  } catch (error) {
    return handleError(c, error);
  }
};

export const secondFactorAuth = async (c: Context) => {
  try {
    const { userId, otp } = await c.req.json();
    const { user, tokens } = await SecondFactorAuth(userId, otp);
    return c.json(
      {
        success: true,
        message: "2FA authentication successful",
        data: {
          id: user.id,
          name: user.name,
          email: user.email,
          createdAt: user.createdAt,
          updatedAt: user.updatedAt,
        },
        tokens,
      },
      200,
    );
  } catch (error) {
    return handleError(c, error);
  }
};

export const refreshToken = async (c: Context) => {
  try {
    const { refreshToken } = await c.req.json();
    if (!refreshToken) {
      return c.json(
        { success: false, message: "Refresh token is required" },
        400,
      );
    }

    const { accessToken } = await refreshUserToken(refreshToken);

    return c.json(
      {
        success: true,
        message: "Token refreshed successfully",
        data: { accessToken },
      },
      200,
    );
  } catch (error) {
    return handleError(c, error);
  }
};

export const logout = async (c: Context) => {
  try {
    const user = c.get("user") as any;
    if (!user) return c.json({ success: false, message: "Unauthorized" }, 401);

    await logoutUser(user.id);

    return c.json({ success: true, message: "Logout successful" }, 200);
  } catch (error) {
    return handleError(c, error);
  }
};

export const profile = async (c: Context) => {
  try {
    const user = c.get("user") as any;
    if (!user)
      return c.json({ success: false, message: "User not authenticated" }, 401);

    const userData = await getUserProfile(user.id);

    return c.json(
      {
        success: true,
        data: {
          id: userData.id,
          name: userData.name,
          email: userData.email,
          twoFactorEnabled: userData.twoFactorEnabled !== false,
          createdAt: userData.createdAt,
          updatedAt: userData.updatedAt,
        },
      },
      200,
    );
  } catch (error) {
    return handleError(c, error);
  }
};

export const getProfileById = async (c: Context) => {
  try {
    const { id } = c.req.param();
    const userData = await getUserProfileById(id);

    return c.json(
      {
        success: true,
        data: {
          id: userData.id,
          name: userData.name,
          email: userData.email,
          createdAt: userData.createdAt,
          updatedAt: userData.updatedAt,
        },
      },
      200,
    );
  } catch (error) {
    return handleError(c, error);
  }
};

export const updateProfile = async (c: Context) => {
  try {
    const user = c.get("user") as any;
    if (!user)
      return c.json({ success: false, message: "User not authenticated" }, 401);

    const { name, walletId, twoFactorEnabled } = await c.req.json();
    const userData = await updateUserProfile(user.id, {
      name,
      walletId,
      twoFactorEnabled,
    });

    return c.json(
      {
        success: true,
        message: "Profile updated successfully",
        data: {
          id: userData.id,
          name: userData.name,
          email: userData.email,
          twoFactorEnabled: userData.twoFactorEnabled !== false,
          createdAt: userData.createdAt,
          updatedAt: userData.updatedAt,
        },
      },
      200,
    );
  } catch (error) {
    return handleError(c, error);
  }
};

export const deleteAccount = async (c: Context) => {
  try {
    const user = c.get("user") as any;
    if (!user)
      return c.json({ success: false, message: "User not authenticated" }, 401);

    await eraseHistory(user.id);
    await deleteUserAccount(user.id);

    return c.json(
      { success: true, message: "Account deleted successfully" },
      200,
    );
  } catch (error) {
    return handleError(c, error);
  }
};

// ── Wishlist ────────────────────────────────────────────────────────────────

export const getWishlistController = async (c: Context) => {
  try {
    const user = c.get("user") as any;
    if (!user)
      return c.json({ success: false, message: "User not authenticated" }, 401);
    const data = await getWishlist(user.id);
    return c.json({ success: true, data }, 200);
  } catch (error) {
    return handleError(c, error);
  }
};

export const addWishlistController = async (c: Context) => {
  try {
    const user = c.get("user") as any;
    if (!user)
      return c.json({ success: false, message: "User not authenticated" }, 401);
    const { productId } = await c.req.json();
    if (!productId || String(productId).trim() === "")
      return c.json({ success: false, message: "productId is required" }, 400);
    const data = await addToWishlist(user.id, String(productId));
    return c.json({ success: true, data }, 200);
  } catch (error) {
    return handleError(c, error);
  }
};

export const removeWishlistController = async (c: Context) => {
  try {
    const user = c.get("user") as any;
    if (!user)
      return c.json({ success: false, message: "User not authenticated" }, 401);
    const { productId } = c.req.param();
    const data = await removeFromWishlist(user.id, String(productId));
    return c.json({ success: true, data }, 200);
  } catch (error) {
    return handleError(c, error);
  }
};

// ── Address book ──────────────────────────────────────────────────────────────

export const getAddressesController = async (c: Context) => {
  try {
    const user = c.get("user") as any;
    if (!user)
      return c.json({ success: false, message: "User not authenticated" }, 401);
    const data = await getAddresses(user.id);
    return c.json({ success: true, data }, 200);
  } catch (error) {
    return handleError(c, error);
  }
};

export const replaceAddressesController = async (c: Context) => {
  try {
    const user = c.get("user") as any;
    if (!user)
      return c.json({ success: false, message: "User not authenticated" }, 401);
    const { addresses } = await c.req.json();
    const data = await replaceAddresses(user.id, addresses);
    return c.json({ success: true, data }, 200);
  } catch (error) {
    return handleError(c, error);
  }
};

export const sendVerifyPasswordEmail = async (c: Context) => {
  try {
    const { email } = await c.req.json();
    if (!email)
      return c.json({ success: false, message: "Email is required" }, 400);

    const user = await getUserByEmail(email);
    if (!user)
      return c.json({ success: false, message: "User not found" }, 404);

    const { token, otp } = await setRessetPasswordToken(user.email);

    await mailClient.sendResetPassword(
      user.email,
      user.name,
      token,
      otp,
      new Date(Date.now() + 3600000).toISOString(),
    );

    return c.json(
      { success: true, message: "Reset password email sent", token },
      200,
    );
  } catch (error) {
    return handleError(c, error);
  }
};

export const verifyingResetPassword = async (c: Context) => {
  try {
    const token = c.req.query("token");
    const { otp } = await c.req.json();

    if (!token)
      return c.json({ success: false, message: "Token is required" }, 400);
    if (!otp)
      return c.json({ success: false, message: "OTP is required" }, 400);

    await verifyResetPassword(token, otp);

    return c.json({ success: true, message: "Token is valid" }, 200);
  } catch (error) {
    return handleError(c, error);
  }
};

export const changePassword = async (c: Context) => {
  try {
    const { token, newPassword, oldPassword, logoutOtherDevices } = await c.req.json();

    if (!token)
      return c.json({ success: false, message: "Token is required" }, 400);
    if (!newPassword)
      return c.json({ success: false, message: "New password is required" }, 400);

    // Try reset-token flow first (token stored in DB). Old password not required
    // here because the user proved ownership of the account by verifying the OTP
    // that was emailed to them.
    const byResetToken = await getUserByToken(token).catch(() => null);
    if (byResetToken) {
      await resetPassword(token, newPassword, oldPassword);
      return c.json({ success: true, message: "Complete change password." }, 200);
    }

    // Fall back to JWT access-token flow (logged-in user changing their own password).
    // Here oldPassword is required to defend against a stolen-session takeover.
    if (!oldPassword)
      return c.json({ success: false, message: "Old password is required" }, 400);

    let userId: string;
    try {
      const decoded = JwtService.verifyAccessToken(token) as { userId: string };
      userId = decoded.userId;
    } catch {
      return c.json({ success: false, message: "USER_NOT_FOUND" }, 404);
    }

    const tokens = await changeShopperPassword(userId, oldPassword, newPassword, logoutOtherDevices === true);
    return c.json({ success: true, message: "Complete change password.", ...(tokens && { tokens }) }, 200);
  } catch (error) {
    return handleError(c, error);
  }
};
