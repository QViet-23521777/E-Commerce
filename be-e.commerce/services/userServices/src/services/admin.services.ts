import crypto from "crypto";
import { randomInt, createHash } from "crypto";
import argon2 from "argon2";
import bcrypt from "bcrypt";
import { and, desc, eq, getTableColumns, gte, lt, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { guardDb, isUniqueViolation, rethrowDb } from "../db/pgErrors";
import { adminInvites, roles, users } from "../db/schema";
import { JwtService } from "../utils/jwtService";
import { verifyPassword } from "../utils/password";
import { StaffRole, getRoleId, getRoleName } from "./role.services";
import { findUserById, normalizeEmail } from "./userServices";

type InviteRow = typeof adminInvites.$inferSelect;
type UserRow = typeof users.$inferSelect;

const sha256 = (v: unknown) => createHash("sha256").update(String(v ?? "")).digest("hex");
const isAdminRole = (name: string | null) => name === "admin" || name === "superadmin";

export const ADMIN_OTP_TTL_MINUTES = 5;
// Wrong guesses allowed per OTP; logging in again issues a new code and budget.
const ADMIN_OTP_MAX_ATTEMPTS = 5;

/** The invite as the Mongo document looked (minus __v); null fields left out. */
export const toInviteView = (row: InviteRow) => {
  const view: Record<string, unknown> = {};
  const fields: [string, unknown][] = [
    ["name", row.name],
    ["email", row.email],
    ["token", row.token],
    ["status", row.status],
    ["createdBy", row.createdBy],
    ["ipCreatedBy", row.ipCreatedBy],
    ["expiredAt", row.expiredAt],
    ["approvedAt", row.approvedAt],
    ["_id", row.id],
    ["createdAt", row.createdAt],
    ["updatedAt", row.updatedAt],
  ];
  for (const [key, value] of fields) {
    if (value !== null && value !== undefined) view[key] = value;
  }
  return view as {
    _id: string;
    name: string;
    email: string;
    token: string;
    status: string;
    createdBy?: string;
    ipCreatedBy?: string;
    expiredAt?: Date;
    approvedAt?: Date;
    createdAt: Date;
    updatedAt: Date;
  };
};

/** A user without any secret (password, refreshToken, otp, token). */
export const toSafeUserView = (row: UserRow) => ({
  _id: row.id,
  name: row.name,
  email: row.email,
  roleId: row.roleId,
  isActive: row.isActive,
  isVerified: row.isVerified,
  twoFactorEnabled: row.twoFactorEnabled,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const findUserByEmail = async (email: unknown) => {
  if (typeof email !== "string" || email.includes("\u0000")) return null;
  const [row] = await getDb().select().from(users).where(eq(users.email, normalizeEmail(email))).limit(1);
  return row ?? null;
};

export const createAdmin = guardDb(
  async (name: string, email: string, ip: string, superAdminId?: string) => {
    if (await findUserByEmail(email)) {
      throw new Error("Email already exists");
    }
    const token = crypto.randomBytes(32).toString("hex");
    if (!(await getRoleId("admin"))) {
      throw new Error("Admin role not found");
    }
    // Only a real user id can be recorded as the creator (Mongo stored any string).
    const creator = superAdminId ? await findUserById(superAdminId) : null;

    // was AdminInvite.create({ … expiredAt: now + 24 h })
    const [row] = await getDb()
      .insert(adminInvites)
      .values({
        name: String(name ?? ""),
        email: normalizeEmail(email),
        token: sha256(token),
        status: "pending",
        createdBy: creator?.id ?? null,
        expiredAt: sql`now() + interval '24 hours'`,
        ipCreatedBy: ip,
      })
      .returning();
    return { adminInvite: toInviteView(row), token };
  },
);

export const verifyAdmin = async (email: string, token: string, password: string) => {
  try {
    if (typeof email !== "string" || typeof token !== "string" || email.includes("\u0000")) {
      throw new Error("Invalid token or email");
    }
    // was AdminInvite.findOne({ email, token: hashedToken })
    const [invite] = await getDb()
      .select({
        ...getTableColumns(adminInvites),
        expired: sql<boolean>`(${adminInvites.expiredAt} is not null and ${adminInvites.expiredAt} < now())`,
      })
      .from(adminInvites)
      .where(and(eq(adminInvites.email, normalizeEmail(email)), eq(adminInvites.token, sha256(token))))
      .limit(1);
    if (!invite) throw new Error("Invalid token or email");

    if (invite.status !== "pending") throw new Error("Invite already used or expired");

    if (invite.expired) {
      await getDb()
        .update(adminInvites)
        .set({ status: "expired", updatedAt: sql`now()` })
        .where(eq(adminInvites.id, invite.id));
      throw new Error("Invite has expired");
    }

    const roleId = await getRoleId("admin");
    if (!roleId) throw new Error("Admin role not found");
    if (!password) throw new Error("Password is required");
    const hashed = await bcrypt.hash(password, 10);

    // was User.create(...) then invite.save() — now one transaction
    const user = await getDb().transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          name: String(invite.name).trim().toLowerCase(),
          email: invite.email,
          password: hashed,
          roleId,
        })
        .returning();
      await tx
        .update(adminInvites)
        .set({ status: "approved", approvedAt: sql`now()`, updatedAt: sql`now()` })
        .where(eq(adminInvites.id, invite.id));
      return created;
    });

    return { user: toSafeUserView(user) };
  } catch (err) {
    if (isUniqueViolation(err)) throw new Error("Email already exists");
    return rethrowDb(err);
  }
};

export const adminLogin = guardDb(async (email: string, password: string) => {
  const user = await findUserByEmail(email);
  if (!user) {
    throw new Error("INVALID_CREDENTIALS");
  }
  const isMatch = await verifyPassword(user.password, password);
  if (!isMatch) {
    throw new Error("INVALID_CREDENTIALS");
  }
  const roleName = await getRoleName(user.roleId);
  if (!isAdminRole(roleName)) {
    throw new Error("NOT_AN_ADMIN");
  }
  const role = roleName as "admin" | "superadmin";

  // Admins always get an OTP: the admin routes are reachable from the internet,
  // so the per-account twoFactorEnabled toggle (meant for buyers) is ignored here.
  const otp = randomInt(100000, 1000000).toString();
  const [saved] = await getDb()
    .update(users)
    .set({
      otp: sha256(otp),
      otpExpiresAt: sql`now() + make_interval(mins => ${ADMIN_OTP_TTL_MINUTES})`,
      otpAttempts: 0,
      updatedAt: sql`now()`,
    })
    .where(eq(users.id, user.id))
    .returning();
  return {
    user: saved,
    otp: otp as string | null,
    twoFactorEnabled: true,
    tokens: null as null | ReturnType<typeof JwtService.generateTokenPair>,
    role,
  };
});

export const adminSecondFactorAuth = guardDb(async (userId: string, otp: string) => {
  const user = await findUserById(userId);
  if (!user) throw new Error("USER_NOT_FOUND");
  if (!otp) throw new Error("OTP_REQUIRED");

  // Spend one attempt before comparing, in a single conditional UPDATE, so
  // parallel guesses cannot get past the limit between a read and a write.
  const [attempt] = await getDb()
    .update(users)
    .set({ otpAttempts: sql`${users.otpAttempts} + 1` })
    .where(and(eq(users.id, user.id), lt(users.otpAttempts, ADMIN_OTP_MAX_ATTEMPTS)))
    .returning({
      otp: users.otp,
      expired: sql<boolean>`(${users.otpExpiresAt} is not null and ${users.otpExpiresAt} < now())`,
    });
  if (!attempt) throw new Error("OTP_ATTEMPTS_EXCEEDED");
  if (attempt.expired) throw new Error("OTP_EXPIRED");
  if (sha256(otp) !== attempt.otp) throw new Error("INVALID_OTP");

  const roleName = await getRoleName(user.roleId);
  if (!isAdminRole(roleName)) {
    throw new Error("NOT_AN_ADMIN");
  }
  const role = roleName as "admin" | "superadmin";

  const tokens = JwtService.generateTokenPair({ userId: user.id, email: user.email, role });
  const [saved] = await getDb()
    .update(users)
    .set({
      refreshToken: tokens.refreshToken,
      otp: null,
      otpExpiresAt: null,
      otpAttempts: 0,
      updatedAt: sql`now()`,
    })
    .where(eq(users.id, user.id))
    .returning();
  return { user: saved, tokens, role };
});

// Shared guard for ban/unban: verifies the caller is an admin/superadmin and the
// target is a regular account (admins/superadmins can't be (de)activated here).
const assertCanModerate = async (adminId: string, userId: string) => {
  const [admin, user] = await Promise.all([findUserById(adminId), findUserById(userId)]);

  if (!admin) throw new Error("Admin not found");
  if (!user) throw new Error("User not found");

  if (!isAdminRole(await getRoleName(admin.roleId))) {
    throw new Error("Only admins can ban users");
  }
  if (isAdminRole(await getRoleName(user.roleId))) {
    throw new Error("Cannot ban an admin or superadmin");
  }
  return user;
};

const setActive = async (id: string, isActive: boolean) => {
  const [saved] = await getDb()
    .update(users)
    .set({ isActive, updatedAt: sql`now()` })
    .where(eq(users.id, id))
    .returning();
  return saved;
};

export const banUser = guardDb(async (adminId: string, userId: string) => {
  const user = await assertCanModerate(adminId, userId);
  return setActive(user.id, false);
});

export const unbanUser = guardDb(async (adminId: string, userId: string) => {
  const user = await assertCanModerate(adminId, userId);
  return setActive(user.id, true);
});

/**
 * An account an admin makes for a hub worker or shipper: already
 * verified and with 2FA off, so the person signs in straight away at their
 * portal. Which hub they work for is set in tracking-service, not here.
 */
export const createStaffAccount = async (input: { name: string; email: string; password: string; role: StaffRole }) => {
  try {
    const roleId = await getRoleId(input.role);
    if (!roleId) throw new Error("ROLE_NOT_FOUND");
    const [row] = await getDb()
      .insert(users)
      .values({
        name: String(input.name).trim().toLowerCase(),
        email: normalizeEmail(input.email),
        password: await argon2.hash(input.password),
        roleId,
        isVerified: true,
        twoFactorEnabled: false,
      })
      .returning({ id: users.id, name: users.name, email: users.email });
    return { ...row, role: input.role };
  } catch (err) {
    if (isUniqueViolation(err)) throw new Error("EMAIL_EXISTS");
    return rethrowDb(err);
  }
};

// Admin account directory: every user joined with its role name and current
// active/verified status. Was find().populate("roleId").sort({ createdAt: -1 }).
export const listUsers = guardDb(async () => {
  const rows = await getDb()
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: roles.name,
      isActive: users.isActive,
      isVerified: users.isVerified,
      twoFactorEnabled: users.twoFactorEnabled,
      createdAt: users.createdAt,
    })
    .from(users)
    .leftJoin(roles, eq(roles.id, users.roleId))
    .orderBy(desc(users.createdAt), desc(users.id));

  return rows.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role ?? "user",
    isActive: u.isActive !== false,
    isVerified: u.isVerified === true,
    twoFactorEnabled: u.twoFactorEnabled !== false,
    createdAt: u.createdAt,
  }));
});

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Total users and a 6-month signup trend, grouped by UTC month (was a
 * countDocuments + $year/$month aggregate in the controller).
 */
export const getAdminStats = guardDb(async (now: Date = new Date()) => {
  const [{ total }] = await getDb().select({ total: sql<number>`count(*)::int` }).from(users);

  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
  const year = sql<number>`extract(year from ${users.createdAt} at time zone 'UTC')::int`;
  const month = sql<number>`extract(month from ${users.createdAt} at time zone 'UTC')::int`;
  const rows = await getDb()
    .select({ y: year, m: month, count: sql<number>`count(*)::int` })
    .from(users)
    .where(gte(users.createdAt, start))
    .groupBy(year, month);
  const counts = new Map(rows.map((r) => [`${r.y}-${r.m}`, r.count]));

  const monthlySignups: { month: string; value: number }[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`;
    monthlySignups.push({ month: MONTHS[d.getUTCMonth()], value: counts.get(key) ?? 0 });
  }

  return { totalUsers: total, monthlySignups };
});
