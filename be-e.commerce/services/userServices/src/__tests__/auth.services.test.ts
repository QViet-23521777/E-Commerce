import { USER_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import argon2 from "argon2";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { isUuid } from "../db/pgErrors";
import { roles, userProfiles, userWishlist, users } from "../db/schema";
import { seedRoles } from "../scripts/seed.role";
import { JwtService } from "../utils/jwtService";
import {
  SecondFactorAuth,
  changePasswordByUserId,
  deleteUserAccount,
  ensureProfile,
  getUserProfile,
  getUserProfileById,
  loginUser,
  logoutUser,
  refreshUserToken,
  registerUser,
  resetPassword,
  setRessetPasswordToken,
  updateUserProfile,
  verifyResetPassword,
  verifyUserEmail,
} from "../services/userServices";

before(setupTestDb);
beforeEach(async () => {
  await resetTables(...USER_TABLES);
  await seedRoles();
});
after(teardownTestDb);

const OLD_ID = "65f0a1b2c3d4e5f6a7b8c9d0";
const PASSWORD = "Passw0rd!x";
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const row = async (id: string) => (await getDb().select().from(users).where(eq(users.id, id)))[0];
const register = (email = "Bl.User@Example.com") =>
  registerUser({ name: " Bl User ", email, password: PASSWORD });

test("registerUser lowercases email and name", async () => {
  const { user, tokens, Token } = await registerUser({
    name: " Bl User ",
    email: " Bl.User@Example.com ",
    password: PASSWORD,
  });
  assert.equal(user.email, "bl.user@example.com");
  assert.equal(user.name, "bl user");
  assert.ok(isUuid(user.id));
  assert.ok(tokens.accessToken);
  assert.equal(Token.length, 64);

  const stored = await row(user.id);
  assert.equal(stored.refreshToken, tokens.refreshToken);
  const [role] = await getDb().select().from(roles).where(eq(roles.id, stored.roleId));
  assert.equal(role.name, "user");
});

test("registering an email twice in any case fails", async () => {
  await register();
  await assert.rejects(register("BL.USER@example.com"), { message: "EMAIL_EXISTS" });

  const results = await Promise.allSettled([register("same@x.com"), register("same@x.com")]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const rejected = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.message, "EMAIL_EXISTS");
});

test("loginUser accepts any email case and sets a hashed otp", async () => {
  const { user } = await register();
  const res = await loginUser({ email: "BL.USER@EXAMPLE.COM ", password: PASSWORD });
  assert.equal(res.twoFactorEnabled, true);
  assert.match(res.otp!, /^\d{6}$/);
  assert.equal((await row(user.id)).otp, sha256(res.otp!));

  await assert.rejects(loginUser({ email: "bl.user@example.com", password: "wrong" }), {
    message: "INVALID_CREDENTIALS",
  });

  await getDb().update(users).set({ isActive: false }).where(eq(users.id, user.id));
  await assert.rejects(loginUser({ email: "bl.user@example.com", password: PASSWORD }), {
    message: "ACCOUNT_DISABLED",
  });

  await getDb()
    .update(users)
    .set({ isActive: true, twoFactorEnabled: false })
    .where(eq(users.id, user.id));
  const no2fa = await loginUser({ email: "bl.user@example.com", password: PASSWORD });
  assert.equal(no2fa.otp, null);
  assert.equal((await row(user.id)).otp, null);
});

test("SecondFactorAuth checks the otp and clears it", async () => {
  const { user } = await register();
  const { otp } = await loginUser({ email: "bl.user@example.com", password: PASSWORD });

  await assert.rejects(SecondFactorAuth(user.id, "000000"), { message: "INVALID_OTP" });
  const ok = await SecondFactorAuth(user.id, otp!);
  assert.ok(ok.tokens.accessToken);
  assert.equal((await row(user.id)).otp, null);
  await assert.rejects(SecondFactorAuth(OLD_ID, "123456"), { message: "USER_NOT_FOUND" });
});

test("verifyUserEmail creates exactly one profile", async () => {
  const { user, Token } = await register();
  await verifyUserEmail(Token);
  const stored = await row(user.id);
  assert.equal(stored.isVerified, true);
  assert.equal(stored.token, null);

  await Promise.all([ensureProfile(user.id), ensureProfile(user.id), ensureProfile(user.id)]);
  assert.equal((await getDb().select().from(userProfiles)).length, 1);

  await assert.rejects(verifyUserEmail("nope"), { message: "INVALID_TOKEN" });

  const other = await register("late@x.com");
  await getDb()
    .update(users)
    .set({ tokenExpiredAt: sql`now() - interval '1 hour'` })
    .where(eq(users.id, other.user.id));
  await assert.rejects(verifyUserEmail(other.Token), { message: "TOKEN_EXPIRED" });
});

test("refreshUserToken and logoutUser", async () => {
  const { user, tokens } = await register();
  const refreshed = await refreshUserToken(tokens.refreshToken);
  assert.ok(refreshed.accessToken);

  await logoutUser(user.id);
  await assert.rejects(refreshUserToken(tokens.refreshToken), { message: "INVALID_TOKEN" });
  await logoutUser("x");

  const legacy = JwtService.generateTokenPair({ userId: OLD_ID, email: "a@b.c", role: "user" });
  await assert.rejects(refreshUserToken(legacy.refreshToken), { message: "INVALID_TOKEN" });
});

test("ids from JWTs and bodies are guarded", async () => {
  await assert.rejects(changePasswordByUserId(OLD_ID, "a", "b"), { message: "USER_NOT_FOUND" });
  await assert.rejects(SecondFactorAuth("x", "1"), { message: "USER_NOT_FOUND" });
});

test("profile lookups hide secrets and guard ids", async () => {
  const { user } = await register();
  const profile = await getUserProfile(user.id);
  assert.equal(profile.email, "bl.user@example.com");
  assert.ok(!("password" in profile));
  assert.ok(!("refreshToken" in profile));
  await assert.rejects(getUserProfileById("not-an-id"), { message: "USER_NOT_FOUND" });
});

test("updateUserProfile", async () => {
  const { user } = await register();
  const updated = await updateUserProfile(user.id, { name: "New", twoFactorEnabled: false });
  assert.equal(updated.name, "new");
  assert.equal((await row(user.id)).twoFactorEnabled, false);

  // No profile yet → walletId is not written and no profile is created.
  await updateUserProfile(user.id, { walletId: "w1" });
  assert.equal((await getDb().select().from(userProfiles)).length, 0);

  await ensureProfile(user.id);
  await updateUserProfile(user.id, { walletId: "w1" });
  const [profile] = await getDb().select().from(userProfiles);
  assert.equal(profile.walletId, "w1");
});

test("password reset and change", async () => {
  const { user } = await register();
  const { token, otp } = await setRessetPasswordToken("BL.USER@example.com");
  assert.ok(token);
  assert.equal((await row(user.id)).otp, sha256(otp));

  await verifyResetPassword(token, otp);
  assert.equal((await row(user.id)).otp, null);

  await resetPassword(token, "N3wPass!x");
  const after = await row(user.id);
  assert.ok(await argon2.verify(after.password, "N3wPass!x"));
  assert.equal(after.token, null);
  assert.equal(after.refreshToken, null);
  await loginUser({ email: "bl.user@example.com", password: "N3wPass!x" });

  await assert.rejects(changePasswordByUserId(user.id, "wrong", "Other!x1"), {
    message: "OLD_PASSWORD_INCORRECT",
  });
  await assert.rejects(changePasswordByUserId(user.id, "N3wPass!x", "N3wPass!x"), {
    message: "PASSWORD_SAME_AS_OLD",
  });
});

test("deleteUserAccount cascades", async () => {
  const { user } = await register();
  await ensureProfile(user.id);
  await getDb().insert(userWishlist).values({ userId: user.id, productId: "p1" });

  await deleteUserAccount(user.id);
  assert.equal((await getDb().select().from(userProfiles)).length, 0);
  assert.equal((await getDb().select().from(userWishlist)).length, 0);
  await deleteUserAccount("not-an-id");
});

test("refreshUserToken keeps the account's real role (a seller stays a seller)", async () => {
  const { user, tokens } = await register("seller.refresh@example.com");
  const [seller] = await getDb().select().from(roles).where(eq(roles.name, "seller"));
  await getDb().update(users).set({ roleId: seller.id }).where(eq(users.id, user.id));
  const { accessToken } = await refreshUserToken(tokens.refreshToken);
  const decoded = JwtService.verifyAccessToken(accessToken) as { role: string };
  assert.equal(decoded.role, "seller");
});

test("a reset token is opaque and useless until its OTP is confirmed", async () => {
  const { user } = await register();
  await getDb().update(users).set({ twoFactorEnabled: false }).where(eq(users.id, user.id));
  const { token, otp } = await setRessetPasswordToken(user.email);
  assert.throws(() => JwtService.verifyAccessToken(token));
  await assert.rejects(resetPassword(token, "N3wPass!x"), { message: "OTP_REQUIRED" });
  await assert.rejects(verifyResetPassword(token, otp === "111111" ? "222222" : "111111"), { message: "INVALID_OTP" });
  await assert.rejects(resetPassword(token, "N3wPass!x"), { message: "OTP_REQUIRED" });
  // The owner signing in clears users.otp; that must not count as a confirmation.
  await loginUser({ email: user.email, password: PASSWORD });
  await assert.rejects(resetPassword(token, "N3wPass!x"), { message: "OTP_REQUIRED" });

  const again = await setRessetPasswordToken(user.email);
  await verifyResetPassword(again.token, again.otp);
  await resetPassword(again.token, "N3wPass!x");
  assert.equal((await row(user.id)).resetVerified, false);
});

test("asking for a new reset token drops the earlier OTP confirmation", async () => {
  const { user } = await register();
  const first = await setRessetPasswordToken(user.email);
  await verifyResetPassword(first.token, first.otp);
  const second = await setRessetPasswordToken(user.email);
  await assert.rejects(resetPassword(second.token, "N3wPass!x"), { message: "OTP_REQUIRED" });
});

test("the sign-up email token cannot change a password", async () => {
  const { Token } = await register();
  await assert.rejects(resetPassword(Token, "N3wPass!x"), { message: "OTP_REQUIRED" });
});

test("with 2FA on, login gives no tokens and leaves the stored refresh token alone", async () => {
  const { user } = await register();
  const before = (await row(user.id)).refreshToken;
  const login = await loginUser({ email: user.email, password: PASSWORD });
  assert.equal(login.tokens, null);
  assert.ok(login.otp);
  assert.equal((await row(user.id)).refreshToken, before);
});

for (const name of ["admin", "superadmin"] as const) {
  test(`a ${name} cannot use the buyer sign-in, refresh or password reset`, async () => {
    const { user, tokens } = await register();
    const [role] = await getDb().select().from(roles).where(eq(roles.name, name));
    await getDb()
      .update(users)
      .set({ roleId: role.id, otp: sha256("123456") })
      .where(eq(users.id, user.id));

    await assert.rejects(loginUser({ email: user.email, password: "wrong" }), { message: "INVALID_CREDENTIALS" });
    await assert.rejects(loginUser({ email: user.email, password: PASSWORD }), { message: "ADMIN_ACCOUNT" });
    await assert.rejects(SecondFactorAuth(user.id, "123456"), { message: "ADMIN_ACCOUNT" });
    await assert.rejects(refreshUserToken(tokens.refreshToken), { message: "ADMIN_ACCOUNT" });
    await assert.rejects(setRessetPasswordToken(user.email), { message: "ADMIN_ACCOUNT" });
    assert.equal((await row(user.id)).otp, sha256("123456"));
  });
}

// Any code but the right one.
const wrong = (otp: string) => (otp === "111111" ? "222222" : "111111");
const expireOtp = (id: string) =>
  getDb().update(users).set({ otpExpiresAt: sql`now() - interval '1 second'` }).where(eq(users.id, id));

test("a sign-in code allows five guesses, then only a new one works", async () => {
  const { user } = await register();
  const { otp } = await loginUser({ email: user.email, password: PASSWORD });
  // In parallel: guesses must not slip past the limit between a read and a write.
  const guesses = await Promise.allSettled(Array.from({ length: 8 }, () => SecondFactorAuth(user.id, wrong(otp!))));
  const messages = guesses.map((g) => (g as PromiseRejectedResult).reason.message).sort();
  assert.deepEqual(messages, [...Array(5).fill("INVALID_OTP"), ...Array(3).fill("OTP_ATTEMPTS_EXCEEDED")]);
  await assert.rejects(SecondFactorAuth(user.id, otp!), { message: "OTP_ATTEMPTS_EXCEEDED" });

  const again = await loginUser({ email: user.email, password: PASSWORD });
  assert.ok((await SecondFactorAuth(user.id, again.otp!)).tokens);
});

test("a sign-in code stops working after its time", async () => {
  const { user } = await register();
  const { otp } = await loginUser({ email: user.email, password: PASSWORD });
  await expireOtp(user.id);
  await assert.rejects(SecondFactorAuth(user.id, otp!), { message: "OTP_EXPIRED" });
  // A code from before codes had a time limit is as good as expired.
  await getDb().update(users).set({ otpExpiresAt: null }).where(eq(users.id, user.id));
  await assert.rejects(SecondFactorAuth(user.id, otp!), { message: "OTP_EXPIRED" });
});

test("a reset code allows five guesses and expires", async () => {
  const { user } = await register();
  const first = await setRessetPasswordToken(user.email);
  for (let i = 0; i < 5; i++) {
    await assert.rejects(verifyResetPassword(first.token, wrong(first.otp)), { message: "INVALID_OTP" });
  }
  await assert.rejects(verifyResetPassword(first.token, first.otp), { message: "OTP_ATTEMPTS_EXCEEDED" });

  const second = await setRessetPasswordToken(user.email);
  await expireOtp(user.id);
  await assert.rejects(verifyResetPassword(second.token, second.otp), { message: "OTP_EXPIRED" });

  const third = await setRessetPasswordToken(user.email);
  await verifyResetPassword(third.token, third.otp);
  await resetPassword(third.token, "N3wPass!x");
});

test("a banned account gets no tokens from a refresh or a pending sign-in code", async () => {
  const { user, tokens } = await register();
  const { otp } = await loginUser({ email: user.email, password: PASSWORD });
  await getDb().update(users).set({ isActive: false }).where(eq(users.id, user.id));
  await assert.rejects(refreshUserToken(tokens.refreshToken), { message: "ACCOUNT_DISABLED" });
  await assert.rejects(SecondFactorAuth(user.id, otp!), { message: "ACCOUNT_DISABLED" });
});

test("guessing at the buyer endpoint does not use up an admin's attempts", async () => {
  const { user } = await register();
  const [admin] = await getDb().select().from(roles).where(eq(roles.name, "admin"));
  await getDb().update(users).set({ roleId: admin.id, otp: sha256("123456") }).where(eq(users.id, user.id));
  await assert.rejects(SecondFactorAuth(user.id, "000000"), { message: "ADMIN_ACCOUNT" });
  assert.equal((await row(user.id)).otpAttempts, 0);
});
