import { guardDb } from "../db/pgErrors";
import { JwtService } from "../utils/jwtService";
import { verifyPassword } from "../utils/password";
import { StaffRole, getRoleName } from "./role.services";
import { UserRow, findUserByEmail, findUserById, setUser, tokensFor } from "./userServices";

// Callers prove who they are first (password or refresh token), so telling them
// "wrong portal" or "disabled" reveals nothing to a stranger.
const requirePortal = async (user: UserRow, role: StaffRole): Promise<void> => {
  if ((await getRoleName(user.roleId)) !== role) throw new Error("WRONG_PORTAL");
  if (!user.isActive) throw new Error("ACCOUNT_DISABLED");
};

export const staffLogin = guardDb(async (role: StaffRole, email: string, password: string) => {
  const user = await findUserByEmail(email);
  if (!user || !(await verifyPassword(user.password, password))) {
    throw new Error("INVALID_CREDENTIALS");
  }
  await requirePortal(user, role);
  const tokens = await tokensFor(user);
  return { user: await setUser(user.id, { refreshToken: tokens.refreshToken }), tokens };
});

export const staffRefresh = guardDb(async (role: StaffRole, refreshToken: string) => {
  const { userId } = JwtService.verifyRefreshToken(refreshToken);
  const user = await findUserById(userId);
  if (!user || user.refreshToken !== refreshToken) throw new Error("INVALID_TOKEN");
  await requirePortal(user, role);
  return { accessToken: JwtService.generateAccessToken({ userId: user.id, email: user.email, role }) };
});
