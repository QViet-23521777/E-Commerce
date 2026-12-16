import { USER_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import bcrypt from "bcrypt";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { RoleName, adminInvites, roles, users } from "../db/schema";
import { seedRoles } from "../scripts/seed.role";
import {
  adminLogin,
  adminSecondFactorAuth,
  banUser,
  createAdmin,
  createStaffAccount,
  getAdminStats,
  listUsers,
  unbanUser,
  verifyAdmin,
} from "../services/admin.services";
import { staffLogin } from "../services/staff.services";
import { changeShopperPassword, loginUser, setRessetPasswordToken } from "../services/userServices";

before(setupTestDb);
beforeEach(async () => {
  await resetTables(...USER_TABLES);
  await seedRoles();
});
after(teardownTestDb);

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

const makeUser = async (role: RoleName, email: string, extra: Partial<typeof users.$inferInsert> = {}) => {
  const [r] = await getDb().select().from(roles).where(eq(roles.name, role));
  const [u] = await getDb()
    .insert(users)
    .values({ name: email.split("@")[0], email, password: await bcrypt.hash("Adm1n!pass", 10), roleId: r.id, ...extra })
    .returning();
  return u;
};
const invite = async () => (await getDb().select().from(adminInvites))[0];

test("createAdmin stores a hashed token and lowercased email", async () => {
  const { adminInvite, token } = await createAdmin("A", " Bl.Admin@X.com ", "1.2.3.4", undefined);
  assert.equal(adminInvite.email, "bl.admin@x.com");
  assert.equal(adminInvite.status, "pending");
  assert.ok(!("createdBy" in adminInvite));
  assert.ok(!("__v" in adminInvite));
  const stored = await invite();
  assert.notEqual(token, stored.token);
  assert.equal(stored.token, sha256(token));
  assert.deepEqual(Object.keys(adminInvite), [
    "name", "email", "token", "status", "ipCreatedBy", "expiredAt", "_id", "createdAt", "updatedAt",
  ]);

  const boss = await makeUser("superadmin", "boss@x.com");
  const withBoss = await createAdmin("B", "b@x.com", "", boss.id);
  assert.equal(withBoss.adminInvite.createdBy, boss.id);

  for (const by of ["x", randomUUID()]) {
    const r = await createAdmin("C", `c${by.length}@x.com`, "", by);
    const [row] = await getDb().select().from(adminInvites).where(eq(adminInvites.id, r.adminInvite._id));
    assert.equal(row.createdBy, null);
  }

  await assert.rejects(createAdmin("D", "BOSS@x.com", "", undefined), { message: "Email already exists" });
});

test("verifyAdmin creates an admin without leaking secrets", async () => {
  const { token } = await createAdmin("New Admin", "na@x.com", "", undefined);
  const { user } = await verifyAdmin("NA@x.com ", token, "Secr3t!pw");

  for (const secret of ["password", "refreshToken", "otp", "token"]) assert.ok(!(secret in user), secret);
  assert.deepEqual(Object.keys(user), [
    "_id", "name", "email", "roleId", "isActive", "isVerified", "twoFactorEnabled", "createdAt", "updatedAt",
  ]);
  const [stored] = await getDb().select().from(users).where(eq(users.email, "na@x.com"));
  assert.ok(await bcrypt.compare("Secr3t!pw", stored.password));
  const [role] = await getDb().select().from(roles).where(eq(roles.id, stored.roleId));
  assert.equal(role.name, "admin");

  const approved = await invite();
  assert.equal(approved.status, "approved");
  assert.ok(approved.approvedAt);

  await assert.rejects(verifyAdmin("na@x.com", token, "x"), { message: "Invite already used or expired" });
  await assert.rejects(verifyAdmin("na@x.com", "wrong", "x"), { message: "Invalid token or email" });

  const late = await createAdmin("Late", "late@x.com", "", undefined);
  await getDb()
    .update(adminInvites)
    .set({ expiredAt: sql`now() - interval '1 hour'` })
    .where(eq(adminInvites.email, "late@x.com"));
  await assert.rejects(verifyAdmin("late@x.com", late.token, "x"), { message: "Invite has expired" });
  const [expired] = await getDb().select().from(adminInvites).where(eq(adminInvites.email, "late@x.com"));
  assert.equal(expired.status, "expired");
});

test("adminLogin and adminSecondFactorAuth", async () => {
  await makeUser("user", "plain@x.com");
  await assert.rejects(adminLogin("plain@x.com", "Adm1n!pass"), { message: "NOT_AN_ADMIN" });

  const admin = await makeUser("admin", "adm@x.com");
  const step1 = await adminLogin("adm@x.com", "Adm1n!pass");
  assert.match(step1.otp!, /^\d{6}$/);
  await assert.rejects(adminSecondFactorAuth(admin.id, "000000"), { message: "INVALID_OTP" });
  const step2 = await adminSecondFactorAuth(admin.id, step1.otp!);
  assert.equal(step2.role, "admin");
  assert.ok(step2.tokens.accessToken);
  await assert.rejects(adminSecondFactorAuth("x", "1"), { message: "USER_NOT_FOUND" });
  await assert.rejects(adminLogin("adm@x.com", "wrong"), { message: "INVALID_CREDENTIALS" });
});

// Admin accounts are reachable from the internet, so the OTP step cannot be
// switched off per account the way it can for buyers.
test("adminLogin requires an OTP even when the account turned 2FA off", async () => {
  await makeUser("admin", "no2fa@x.com", { twoFactorEnabled: false });
  const step1 = await adminLogin("NO2FA@x.com", "Adm1n!pass");
  assert.match(step1.otp!, /^\d{6}$/);
  assert.equal(step1.tokens, null);
  assert.equal(step1.twoFactorEnabled, true);
});

test("adminSecondFactorAuth rejects an OTP older than five minutes", async () => {
  const admin = await makeUser("admin", "slow@x.com");
  const { otp } = await adminLogin("slow@x.com", "Adm1n!pass");
  await getDb().execute(
    sql`update users set otp_expires_at = now() - interval '1 second' where id = ${admin.id}`,
  );
  await assert.rejects(adminSecondFactorAuth(admin.id, otp!), { message: "OTP_EXPIRED" });
});

test("adminSecondFactorAuth locks the OTP after five wrong guesses until the next login", async () => {
  const admin = await makeUser("admin", "guess@x.com");
  const { otp } = await adminLogin("guess@x.com", "Adm1n!pass");
  const wrong = otp === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) {
    await assert.rejects(adminSecondFactorAuth(admin.id, wrong), { message: "INVALID_OTP" });
  }
  // Even the right code is refused once the attempts are spent.
  await assert.rejects(adminSecondFactorAuth(admin.id, otp!), { message: "OTP_ATTEMPTS_EXCEEDED" });

  // Logging in again issues a fresh code with a fresh budget.
  const again = await adminLogin("guess@x.com", "Adm1n!pass");
  const ok = await adminSecondFactorAuth(admin.id, again.otp!);
  assert.ok(ok.tokens.accessToken);
});

// Admin passwords were stored with bcrypt, changed ones with argon2: both must open the admin sign-in.
test("an admin changes their password and signs in with the new one", async () => {
  const admin = await makeUser("admin", "change@x.com");
  await assert.rejects(changeShopperPassword(admin.id, "wrong", "N3wAdm1n!"), {
    message: "OLD_PASSWORD_INCORRECT",
  });
  await assert.rejects(changeShopperPassword(admin.id, "Adm1n!pass", "Adm1n!pass"), {
    message: "PASSWORD_SAME_AS_OLD",
  });

  await changeShopperPassword(admin.id, "Adm1n!pass", "N3wAdm1n!");
  await assert.rejects(adminLogin("change@x.com", "Adm1n!pass"), { message: "INVALID_CREDENTIALS" });
  const { otp, tokens } = await adminLogin("change@x.com", "N3wAdm1n!");
  assert.match(otp!, /^\d{6}$/);
  assert.equal(tokens, null);

  // And once more, now from an argon2 password.
  await changeShopperPassword(admin.id, "N3wAdm1n!", "Th1rd!pass");
  assert.ok((await adminLogin("change@x.com", "Th1rd!pass")).otp);
});

test("the buyer sign-in and password reset stay closed to admins", async () => {
  await makeUser("admin", "shop@x.com", { twoFactorEnabled: false });
  await assert.rejects(loginUser({ email: "shop@x.com", password: "Adm1n!pass" }), { message: "ADMIN_ACCOUNT" });
  await assert.rejects(loginUser({ email: "shop@x.com", password: "wrong" }), { message: "INVALID_CREDENTIALS" });
  await assert.rejects(setRessetPasswordToken("shop@x.com"), { message: "ADMIN_ACCOUNT" });
});

test("an account with a disabled password cannot sign in anywhere", async () => {
  await makeUser("admin", "off@x.com", { password: "!disabled" });
  await assert.rejects(adminLogin("off@x.com", "!disabled"), { message: "INVALID_CREDENTIALS" });
  await assert.rejects(loginUser({ email: "off@x.com", password: "!disabled" }), { message: "INVALID_CREDENTIALS" });
});

test("ban and unban", async () => {
  const admin = await makeUser("admin", "adm@x.com");
  const other = await makeUser("admin", "adm2@x.com");
  const buyer = await makeUser("user", "buyer@x.com");

  await banUser(admin.id, buyer.id);
  assert.equal((await getDb().select().from(users).where(eq(users.id, buyer.id)))[0].isActive, false);
  await unbanUser(admin.id, buyer.id);
  assert.equal((await getDb().select().from(users).where(eq(users.id, buyer.id)))[0].isActive, true);

  await assert.rejects(banUser(admin.id, other.id), { message: "Cannot ban an admin or superadmin" });
  await assert.rejects(banUser(buyer.id, admin.id), { message: "Only admins can ban users" });
  await assert.rejects(banUser("junk", buyer.id), { message: "Admin not found" });
  await assert.rejects(banUser(admin.id, "65f0a1b2c3d4e5f6a7b8c9d0"), { message: "User not found" });
});

test("listUsers joins role names newest first", async () => {
  await makeUser("user", "a@x.com");
  await makeUser("seller", "b@x.com");
  await makeUser("admin", "c@x.com");
  const list = await listUsers();
  assert.deepEqual(list.map((u) => [u.email, u.role]), [
    ["c@x.com", "admin"],
    ["b@x.com", "seller"],
    ["a@x.com", "user"],
  ]);
  assert.deepEqual(Object.keys(list[0]), [
    "id", "name", "email", "role", "isActive", "isVerified", "twoFactorEnabled", "createdAt",
  ]);
});

test("getAdminStats counts signups by UTC month", async () => {
  for (const [email, at] of [
    ["j1@x.com", "2026-06-01T00:30:00Z"],
    ["j2@x.com", "2026-06-10T00:00:00Z"],
    ["a1@x.com", "2026-04-30T23:30:00Z"],
  ]) {
    await makeUser("user", email, { createdAt: new Date(at) });
  }
  const stats = await getAdminStats(new Date("2026-06-15T12:00:00Z"));
  assert.equal(stats.totalUsers, 3);
  assert.deepEqual(stats.monthlySignups, [
    { month: "Jan", value: 0 },
    { month: "Feb", value: 0 },
    { month: "Mar", value: 0 },
    { month: "Apr", value: 1 },
    { month: "May", value: 0 },
    { month: "Jun", value: 2 },
  ]);
});

test("second-factor-auth answers 429 once the attempts are spent and 401 for an expired code", async () => {
  process.env.INTERNAL_SECRET = "internal_secret";
  const { Hono } = await import("hono");
  const { default: adminRoutes } = await import("../routes/admin.routes");
  const app = new Hono().route("/api/admin", adminRoutes);
  const send = (otp: string, userId: string) =>
    app.request("/api/admin/second-factor-auth", {
      method: "POST",
      headers: { "x-internal-secret": "internal_secret", "content-type": "application/json" },
      body: JSON.stringify({ userId, otp }),
    });

  const admin = await makeUser("admin", "http@x.com");
  const { otp } = await adminLogin("http@x.com", "Adm1n!pass");
  const wrong = otp === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) assert.equal((await send(wrong, admin.id)).status, 400);
  const locked = await send(otp!, admin.id);
  assert.equal(locked.status, 429);
  assert.equal(((await locked.json()) as { message: string }).message, "OTP_ATTEMPTS_EXCEEDED");

  const fresh = await adminLogin("http@x.com", "Adm1n!pass");
  await getDb().execute(
    sql`update users set otp_expires_at = now() - interval '1 second' where id = ${admin.id}`,
  );
  assert.equal((await send(fresh.otp!, admin.id)).status, 401);
});

test("createStaffAccount makes a verified account with the staff role and 2FA off that can log in", async () => {
  const staff = await createStaffAccount({ name: " Nguyen Van Kho ", email: " Kho.Q7@Shop.VN ", password: "Staff123!", role: "hub_staff" });
  assert.deepEqual(Object.keys(staff).sort(), ["email", "id", "name", "role"]);
  assert.equal(staff.email, "kho.q7@shop.vn");
  const [row] = await getDb().select().from(users).where(eq(users.id, staff.id));
  const [role] = await getDb().select().from(roles).where(eq(roles.id, row.roleId));
  assert.equal(role.name, "hub_staff");
  assert.equal(staff.role, "hub_staff");
  assert.equal(row.isVerified, true);
  assert.equal(row.twoFactorEnabled, false);
  assert.notEqual(row.password, "Staff123!");
  assert.ok((await staffLogin("hub_staff", "kho.q7@shop.vn", "Staff123!")).tokens.accessToken);
});

test("createStaffAccount rejects a taken email", async () => {
  await createStaffAccount({ name: "Shipper One", email: "s1@shop.vn", password: "Staff123!", role: "shipper" });
  await assert.rejects(
    createStaffAccount({ name: "Shipper Two", email: "S1@shop.vn", password: "Staff123!", role: "shipper" }),
    /EMAIL_EXISTS/,
  );
});
