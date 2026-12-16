import argon2 from "argon2";
import crypto from "crypto";
import { randomInt, createHash } from "crypto";
import { and, asc, eq, getTableColumns, lt, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { JwtService } from "../utils/jwtService";
import { verifyPassword } from "../utils/password";
import { Conn, getDb } from "../db/client";
import { guardDb, isForeignKeyViolation, isUniqueViolation, isUuid, rethrowDb } from "../db/pgErrors";
import { SavedAddress, userProfiles, userWishlist, users } from "../db/schema";
import { getRoleId, getRoleName, isStaffRole } from "./role.services";

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface UpdateProfileInput {
  name?: string;
  walletId?: string;
  twoFactorEnabled?: boolean;
}

export type UserRow = typeof users.$inferSelect;

/** B8: every email written or looked up goes through this. */
export const normalizeEmail = (email: unknown) => String(email ?? "").trim().toLowerCase();
// Mongoose `name: { lowercase: true, trim: true }`.
const normalizeName = (name: unknown) => String(name ?? "").trim().toLowerCase();
// A value Postgres can compare against a text column (NUL bytes make it throw).
const isText = (v: unknown): v is string => typeof v === "string" && !v.includes("\u0000");
const sha256 = (v: unknown) => createHash("sha256").update(String(v ?? "")).digest("hex");

// Every column except the two secrets — was .select("-password -refreshToken").
const { password: _password, refreshToken: _refreshToken, ...safeColumns } = getTableColumns(users);

/** Full user row by id, or null for a missing or non-uuid id (old ObjectId, junk). */
export const findUserById = async (id: unknown, db: Conn = getDb()): Promise<UserRow | null> => {
  if (!isUuid(id)) return null;
  const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  return row ?? null;
};

export const findUserByEmail = async (email: unknown, db: Conn = getDb()): Promise<UserRow | null> => {
  if (!isText(email)) return null;
  const [row] = await db.select().from(users).where(eq(users.email, normalizeEmail(email))).limit(1);
  return row ?? null;
};

/** User holding `token`, with `expired` computed on the DB clock. */
const findUserByToken = async (token: unknown) => {
  if (!isText(token) || token === "") return null;
  const [row] = await getDb()
    .select({
      ...getTableColumns(users),
      expired: sql<boolean>`(${users.tokenExpiredAt} is null or ${users.tokenExpiredAt} < now())`,
    })
    .from(users)
    .where(eq(users.token, token))
    .limit(1);
  return row ?? null;
};

/** Create the user's profile if it does not exist yet (B2: never a second one). */
export const ensureProfile = async (userId: string, db: Conn = getDb()): Promise<void> => {
  await db.insert(userProfiles).values({ userId }).onConflictDoNothing({ target: userProfiles.userId });
};

// PgUpdateSetSource also accepts sql`` values (e.g. now() + interval).
export const setUser = async (id: string, values: PgUpdateSetSource<typeof users>, db: Conn = getDb()) => {
  const [row] = await db
    .update(users)
    .set({ ...values, updatedAt: sql`now()` })
    .where(eq(users.id, id))
    .returning();
  return row;
};

export const tokensFor = async (user: UserRow, db: Conn = getDb()) =>
  JwtService.generateTokenPair({
    userId: user.id,
    email: user.email,
    role: (await getRoleName(user.roleId, db)) ?? "user",
  });

const OTP_MAX_ATTEMPTS = 5;

/** Columns to store with a new six-digit code: its time limit and a fresh guess count. */
export const otpLimits = (minutes: number) => ({
  otpExpiresAt: sql`now() + make_interval(mins => ${minutes})`,
  otpAttempts: 0,
});

/** Throws unless `matches` accepts the stored code, which is in time and has guesses left. */
export const checkOtp = async (userId: string, matches: (stored: string) => boolean): Promise<void> => {
  // Spend one attempt before comparing, in a single conditional UPDATE, so
  // parallel guesses cannot get past the limit between a read and a write.
  const [attempt] = await getDb()
    .update(users)
    .set({ otpAttempts: sql`${users.otpAttempts} + 1` })
    .where(and(eq(users.id, userId), lt(users.otpAttempts, OTP_MAX_ATTEMPTS)))
    .returning({
      otp: users.otp,
      expired: sql<boolean>`coalesce(${users.otpExpiresAt} < now(), true)`,
    });
  if (!attempt) throw new Error("OTP_ATTEMPTS_EXCEEDED");
  if (attempt.otp === null || !matches(attempt.otp)) throw new Error("INVALID_OTP");
  if (attempt.expired) throw new Error("OTP_EXPIRED");
};

/** Admins sign in through /api/admin, which always asks for an OTP. */
const refuseAdmin = async (user: UserRow): Promise<void> => {
  const role = await getRoleName(user.roleId);
  if (role === "admin" || role === "superadmin") throw new Error("ADMIN_ACCOUNT");
};

/** Hub staff and shippers sign in through /api/staff. */
const refuseStaff = async (user: UserRow): Promise<void> => {
  if (isStaffRole(await getRoleName(user.roleId))) throw new Error("WRONG_PORTAL");
};

/** The sign-in half of this file is for buyers and sellers only. */
const requireShopper = async (user: UserRow): Promise<void> => {
  await refuseAdmin(user);
  await refuseStaff(user);
};

export const registerUser = async ({ name, email, password }: RegisterInput) => {
  try {
    // was User.findOne({ email })
    if (await findUserByEmail(email)) throw new Error("EMAIL_EXISTS");

    const hashedPassword = await argon2.hash(password);
    const Token = crypto.randomBytes(32).toString("hex");
    const roleId = await getRoleId("user");
    if (!roleId) throw new Error("ROLE_NOT_FOUND");

    // was new User(...).save(); user.refreshToken = …; save() — now one transaction
    const user = await getDb().transaction(async (tx) => {
      const [created] = await tx
        .insert(users)
        .values({
          name: normalizeName(name),
          email: normalizeEmail(email),
          password: hashedPassword,
          token: Token,
          tokenExpiredAt: sql`now() + interval '24 hours'`,
          roleId,
        })
        .returning();
      const tokens = JwtService.generateTokenPair({ userId: created.id, email: created.email, role: "user" });
      const saved = await setUser(created.id, { refreshToken: tokens.refreshToken }, tx);
      return { saved, tokens };
    });
    return { user: user.saved, tokens: user.tokens, Token };
  } catch (err) {
    // Two concurrent sign-ups: the loser hits the unique index.
    if (isUniqueViolation(err)) throw new Error("EMAIL_EXISTS");
    return rethrowDb(err);
  }
};

export const loginUser = guardDb(async ({ email, password }: LoginInput) => {
  const user = await findUserByEmail(email);
  if (!user) throw new Error("INVALID_CREDENTIALS");

  const isPasswordValid = await verifyPassword(user.password, password);
  if (!isPasswordValid) throw new Error("INVALID_CREDENTIALS");

  // A banned account (isActive === false, set by admin ban-user) must not be
  // able to obtain tokens — block here before any token is minted or OTP set.
  if (user.isActive === false) throw new Error("ACCOUNT_DISABLED");
  await requireShopper(user);

  // Honor the per-account toggle (2FA stays on unless explicitly turned off).
  const twoFactorEnabled = user.twoFactorEnabled !== false;
  const otp = twoFactorEnabled ? randomInt(100000, 1000000).toString() : null;
  // With 2FA on, tokens are only issued by SecondFactorAuth.
  const tokens = twoFactorEnabled ? null : await tokensFor(user);
  const saved = await setUser(user.id, {
    ...(tokens && { refreshToken: tokens.refreshToken }),
    otp: otp ? sha256(otp) : null,
    ...otpLimits(5),
  });

  return { user: saved, tokens, otp, twoFactorEnabled };
});

export const SecondFactorAuth = guardDb(async (userId: string, otp: string) => {
  const user = await findUserById(userId);
  if (!user) throw new Error("USER_NOT_FOUND");
  if (!otp) throw new Error("OTP_REQUIRED");
  // First, so nobody can use up an admin's attempts from this public endpoint.
  await requireShopper(user);
  await checkOtp(user.id, (stored) => stored === sha256(otp));
  // Banned after the code was sent.
  if (!user.isActive) throw new Error("ACCOUNT_DISABLED");
  const tokens = await tokensFor(user);
  const saved = await setUser(user.id, { refreshToken: tokens.refreshToken, otp: null });
  return { user: saved, tokens };
});

export const verifyUserEmail = guardDb(async (token: string) => {
  const user = await findUserByToken(token);
  if (!user) throw new Error("INVALID_TOKEN");
  if (user.expired) throw new Error("TOKEN_EXPIRED");

  // was user.save() then UserProfile.findOne → create (could race into two profiles, B2)
  await getDb().transaction(async (tx) => {
    await setUser(user.id, { isVerified: true, token: null, tokenExpiredAt: null }, tx);
    await ensureProfile(user.id, tx);
  });
});

export const refreshUserToken = guardDb(async (refreshToken: string) => {
  const decoded = JwtService.verifyRefreshToken(refreshToken);

  const user = await findUserById(decoded.userId);
  if (!user || user.refreshToken !== refreshToken) {
    throw new Error("INVALID_TOKEN");
  }
  await requireShopper(user);
  if (!user.isActive) throw new Error("ACCOUNT_DISABLED");

  // The account's current role: a seller's refreshed token must still open the shop hub.
  const accessToken = JwtService.generateAccessToken({
    userId: user.id,
    email: user.email,
    role: (await getRoleName(user.roleId)) ?? "user",
  });

  return { accessToken };
});

export const logoutUser = guardDb(async (userId: string) => {
  if (!isUuid(userId)) return;
  // was user.refreshToken = undefined; save()
  await getDb()
    .update(users)
    .set({ refreshToken: null, updatedAt: sql`now()` })
    .where(eq(users.id, userId));
});

const safeUserWhere = async (where: ReturnType<typeof eq>) => {
  const [row] = await getDb().select(safeColumns).from(users).where(where).limit(1);
  if (!row) throw new Error("USER_NOT_FOUND");
  return row;
};

export const getUserProfile = guardDb(async (userId: string) => {
  if (!isUuid(userId)) throw new Error("USER_NOT_FOUND");
  return safeUserWhere(eq(users.id, userId));
});

export const getUserProfileById = guardDb(async (id: string) => {
  if (!isUuid(id)) throw new Error("USER_NOT_FOUND");
  return safeUserWhere(eq(users.id, id));
});

export const getUserByEmail = guardDb(async (email: string) => {
  if (!isText(email)) throw new Error("USER_NOT_FOUND");
  return safeUserWhere(eq(users.email, normalizeEmail(email)));
});

export const getUserByToken = guardDb(async (token: string) => {
  if (!isText(token) || token === "") throw new Error("USER_NOT_FOUND");
  return safeUserWhere(eq(users.token, token));
});

export const updateUserProfile = guardDb(
  async (userId: string, { name, walletId, twoFactorEnabled }: UpdateProfileInput) => {
    const user = await findUserById(userId);
    if (!user) throw new Error("USER_NOT_FOUND");

    const values: Partial<typeof users.$inferInsert> = {};
    if (name) values.name = normalizeName(name);
    if (typeof twoFactorEnabled === "boolean") values.twoFactorEnabled = twoFactorEnabled;

    // Only an existing profile gets the wallet id (was findOne + save, no upsert).
    if (walletId) {
      await getDb()
        .update(userProfiles)
        .set({ walletId: String(walletId), updatedAt: sql`now()` })
        .where(eq(userProfiles.userId, user.id));
    }

    return setUser(user.id, values);
  },
);

export const deleteUserAccount = guardDb(async (userId: string) => {
  if (!isUuid(userId)) return;
  // Profile and wishlist go with it (FK cascade).
  await getDb().delete(users).where(eq(users.id, userId));
});

// ── Wishlist ──────────────────────────────────────────────────────────────
// One row per (user, catalogue product) in user_wishlist (was the profile's
// `productId` array). Adding also makes sure the profile row exists.

/** Wishlist product ids, oldest first (the order they were added). */
export const listWishlist = async (userId: string, db: Conn = getDb()): Promise<string[]> => {
  if (!isUuid(userId)) return [];
  const rows = await db
    .select({ productId: userWishlist.productId })
    .from(userWishlist)
    .where(eq(userWishlist.userId, userId))
    .orderBy(asc(userWishlist.createdAt), asc(userWishlist.productId));
  return rows.map((r) => r.productId);
};

export const getWishlist = guardDb(async (userId: string): Promise<string[]> => listWishlist(userId));

export const addToWishlist = async (userId: string, productId: string): Promise<string[]> => {
  if (!isUuid(userId)) throw new Error("USER_NOT_FOUND");
  try {
    // was findOneAndUpdate({ userId }, { $addToSet: { productId } }, { upsert: true })
    return await getDb().transaction(async (tx) => {
      await ensureProfile(userId, tx);
      await tx.insert(userWishlist).values({ userId, productId }).onConflictDoNothing();
      return listWishlist(userId, tx);
    });
  } catch (err) {
    // No such user (the profile/wishlist FK fails) — Mongo upserted an orphan profile.
    if (isForeignKeyViolation(err)) throw new Error("USER_NOT_FOUND");
    return rethrowDb(err);
  }
};

export const removeFromWishlist = guardDb(async (userId: string, productId: string): Promise<string[]> => {
  if (!isUuid(userId)) return [];
  // was findOneAndUpdate({ userId }, { $pull: { productId } })
  await getDb()
    .delete(userWishlist)
    .where(and(eq(userWishlist.userId, userId), eq(userWishlist.productId, String(productId))));
  return listWishlist(userId);
});

// ── Address book ──────────────────────────────────────────────────────────
// Whole-array replace (the storefront does add/edit/delete/default locally and
// saves the resulting list), mirroring the cart service's whole-cart PUT.

const ADDRESS_TEXT_KEYS = ["label", "name", "line1", "line2", "city", "zip", "country", "phone"] as const;

/**
 * Sanitize one address like the old Mongoose subschema did: trimmed strings,
 * numeric id, isDefault defaulting to false, unknown keys dropped. Also fixes
 * the key order, which jsonb does not keep.
 */
export const toAddress = (raw: unknown): SavedAddress => {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const id = Number(r.id);
  if (r.id !== undefined && r.id !== null && Number.isFinite(id)) out.id = id;
  for (const key of ADDRESS_TEXT_KEYS) {
    const v = r[key];
    // NUL bytes cannot be stored in jsonb text.
    if (v !== undefined && v !== null) out[key] = String(v).replace(/\u0000/g, "").trim();
  }
  out.isDefault = r.isDefault === true || r.isDefault === "true";
  return out as unknown as SavedAddress;
};

export const getAddresses = guardDb(async (userId: string): Promise<SavedAddress[]> => {
  if (!isUuid(userId)) return [];
  const [row] = await getDb()
    .select({ addresses: userProfiles.addresses })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  return (row?.addresses ?? []).map(toAddress);
});

export const replaceAddresses = async (userId: string, addresses: SavedAddress[]): Promise<SavedAddress[]> => {
  if (!isUuid(userId)) throw new Error("USER_NOT_FOUND");
  const clean = Array.isArray(addresses) ? addresses.map(toAddress) : [];
  try {
    // was findOneAndUpdate({ userId }, { $set: { addresses } }, { upsert: true })
    await getDb()
      .insert(userProfiles)
      .values({ userId, addresses: clean })
      .onConflictDoUpdate({
        target: userProfiles.userId,
        set: { addresses: clean, updatedAt: sql`now()` },
      });
    return clean;
  } catch (err) {
    if (isForeignKeyViolation(err)) throw new Error("USER_NOT_FOUND");
    return rethrowDb(err);
  }
};

export const setRessetPasswordToken = guardDb(async (email: string) => {
  const user = await findUserByEmail(email);
  if (!user) throw new Error("USER_NOT_FOUND");
  await refuseAdmin(user);

  // Opaque on purpose: the API returns it to the caller, so it must prove nothing by itself.
  const token = crypto.randomBytes(32).toString("hex");

  const otp = randomInt(100000, 1000000).toString();

  await setUser(user.id, {
    token,
    tokenExpiredAt: sql`now() + interval '1 hour'`,
    otp: sha256(otp),
    ...otpLimits(60),
    resetVerified: false,
  });

  return { token, otp };
});

export const verifyResetPassword = guardDb(async (token: string, otp: string) => {
  const user = await findUserByToken(token);
  if (!user) throw new Error("INVALID_TOKEN");
  if (user.expired) throw new Error("TOKEN_EXPIRED");

  await checkOtp(user.id, (stored) => stored === sha256(otp));

  await setUser(user.id, { otp: null, resetVerified: true });
});

/**
 * With `logoutOthers` the stored refresh token is replaced, so no other device
 * can renew its session, and the new pair is returned for the calling device.
 */
export const changePasswordByUserId = guardDb(
  async (userId: string, oldPassword: string, newPassword: string, logoutOthers = false) => {
    const user = await findUserById(userId);
    if (!user) throw new Error("USER_NOT_FOUND");
    if (!(await verifyPassword(user.password, oldPassword))) {
      throw new Error("OLD_PASSWORD_INCORRECT");
    }
    if (await verifyPassword(user.password, newPassword)) {
      throw new Error("PASSWORD_SAME_AS_OLD");
    }
    const tokens = logoutOthers ? await tokensFor(user) : undefined;
    await setUser(user.id, {
      password: await argon2.hash(newPassword),
      ...(tokens && { refreshToken: tokens.refreshToken }),
    });
    return tokens;
  },
);

/** changePasswordByUserId for the buyer API: staff change theirs at their own portal. */
export const changeShopperPassword = guardDb(
  async (userId: string, oldPassword: string, newPassword: string, logoutOthers = false) => {
    const user = await findUserById(userId);
    if (!user) throw new Error("USER_NOT_FOUND");
    await refuseStaff(user);
    return changePasswordByUserId(userId, oldPassword, newPassword, logoutOthers);
  },
);

export const resetPassword = guardDb(
  async (token: string, newPassword: string, oldPassword?: string) => {
    const user = await findUserByToken(token);
    if (!user) throw new Error("INVALID_TOKEN");
    if (user.expired) throw new Error("TOKEN_EXPIRED");
    if (!user.resetVerified) throw new Error("OTP_REQUIRED");
    if (!newPassword) throw new Error("NEW_PASSWORD_REQUIRED");
    if (await verifyPassword(user.password, newPassword)) {
      throw new Error("PASSWORD_SAME_AS_OLD");
    }
    if (oldPassword && !(await verifyPassword(user.password, oldPassword))) {
      throw new Error("OLD_PASSWORD_INCORRECT");
    }

    await setUser(user.id, {
      password: await argon2.hash(newPassword),
      token: null,
      tokenExpiredAt: null,
      resetVerified: false,
      refreshToken: null,
    });
  },
);
