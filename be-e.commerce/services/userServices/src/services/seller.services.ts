import crypto from "crypto";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { guardDb, isForeignKeyViolation } from "../db/pgErrors";
import { SavedAddress, roles, userProfiles, users } from "../db/schema";
import { JwtService } from "../utils/jwtService";
import { getRoleId, getRoleName } from "./role.services";
import { checkOtp, ensureProfile, findUserById, listWishlist, otpLimits, toAddress } from "./userServices";

interface CreateSellerInput {
  userId: string;
  address: string;
  phone: string;
  walletId?: string;
}

type ProfileRow = typeof userProfiles.$inferSelect;

/** The profile as the Mongo document looked (minus __v): `_id`, wishlist as `productId`. */
export interface ProfileView {
  _id: string;
  userId: string;
  address?: string;
  addresses: SavedAddress[];
  avatar?: string;
  createdAt: Date;
  phone?: string;
  preferences: string[];
  productId: string[];
  searchHistory: string[];
  updatedAt: Date;
  walletId?: string;
}

/**
 * Key order follows the Mongo baseline (`_id, userId`, then the rest A→Z);
 * null columns are left out because Mongo never stored unset fields.
 */
export const toProfileView = (row: ProfileRow, wishlist: string[]): ProfileView => {
  const view: Record<string, unknown> = { _id: row.id, userId: row.userId };
  const rest: Record<string, unknown> = {
    address: row.address,
    addresses: (row.addresses ?? []).map(toAddress),
    avatar: row.avatar,
    createdAt: row.createdAt,
    phone: row.phone,
    preferences: row.preferences,
    productId: wishlist,
    searchHistory: row.searchHistory,
    updatedAt: row.updatedAt,
    walletId: row.walletId,
  };
  for (const [key, value] of Object.entries(rest)) {
    if (value !== null && value !== undefined) view[key] = value;
  }
  return view as unknown as ProfileView;
};

const findProfile = async (userId: string) => {
  const [row] = await getDb().select().from(userProfiles).where(eq(userProfiles.userId, userId)).limit(1);
  return row ?? null;
};

export const createSellerAccount = guardDb(async ({ userId, address, phone }: CreateSellerInput) => {
  const user = await findUserById(userId);
  if (!user) throw new Error("USER_NOT_FOUND");

  const role = await getRoleName(user.roleId);
  if (role === "seller") throw new Error("USER_ALREADY_A_SELLER");
  if (role !== "user") throw new Error("BUYER_ACCOUNT_REQUIRED");
  if (!user.isActive) throw new Error("ACCOUNT_DISABLED");

  if (!(await getRoleId("seller"))) throw new Error("SELLER_ROLE_NOT_FOUND");
  if (!address) throw new Error("ADDRESS_REQUIRED");
  if (!phone) throw new Error("PHONE_REQUIRED");

  // Stored as-is (not hashed), like the Mongo version.
  const otp = crypto.randomInt(100000, 999999).toString();
  const [saved] = await getDb()
    .update(users)
    .set({ otp, ...otpLimits(15), updatedAt: sql`now()` })
    .where(eq(users.id, user.id))
    .returning();
  return { user: saved, otp };
});

export const verifySeller = guardDb(async (userId: string, otp: string) => {
  const user = await findUserById(userId);
  if (!user) throw new Error("USER_NOT_FOUND");
  if ((await getRoleName(user.roleId)) !== "user") throw new Error("BUYER_ACCOUNT_REQUIRED");
  await checkOtp(user.id, (stored) => stored === otp);
  if (!user.isActive) throw new Error("ACCOUNT_DISABLED");

  const sellerRoleId = await getRoleId("seller");
  if (!sellerRoleId) throw new Error("SELLER_ROLE_NOT_FOUND");

  const tokens = JwtService.generateTokenPair({ userId: user.id, email: user.email, role: "seller" });

  // was findOne → create profile (could race into two, B2) + user.save()
  try {
    return await getDb().transaction(async (tx) => {
      await ensureProfile(user.id, tx);
      const updated = await tx
        .update(users)
        .set({ roleId: sellerRoleId, otp: null, refreshToken: tokens.refreshToken, updatedAt: sql`now()` })
        .where(eq(users.id, user.id))
        .returning({ id: users.id });
      // Account deleted since we loaded it.
      if (updated.length === 0) throw new Error("USER_NOT_FOUND");
      // Read the profile in the same transaction so it cannot vanish in between.
      const [profile] = await tx.select().from(userProfiles).where(eq(userProfiles.userId, user.id)).limit(1);
      if (!profile) throw new Error("USER_PROFILE_NOT_FOUND");
      return { userProfile: toProfileView(profile, await listWishlist(user.id, tx)), tokens };
    });
  } catch (err) {
    // ensureProfile's FK fails when the user was deleted mid-call.
    if (isForeignKeyViolation(err)) throw new Error("USER_NOT_FOUND");
    throw err;
  }
});

export const getSellerProfile = guardDb(async (userId: string) => {
  const user = await findUserById(userId);
  if (!user) throw new Error("USER_NOT_FOUND");
  const profile = await findProfile(user.id);
  if (!profile) throw new Error("USER_PROFILE_NOT_FOUND");
  return toProfileView(profile, await listWishlist(user.id));
});

const PROFILE_TEXT_FIELDS = ["walletId", "avatar", "phone", "address"] as const;

export const updateSellerProfile = guardDb(async (userId: string, updates: Record<string, unknown>) => {
  const user = await findUserById(userId);
  if (!user) throw new Error("USER_NOT_FOUND");
  const profile = await findProfile(user.id);
  if (!profile) throw new Error("USER_PROFILE_NOT_FOUND");

  // Whitelist — Mongo's Object.assign let a caller overwrite userId, _id, the wishlist…
  const input = (updates && typeof updates === "object" ? updates : {}) as Record<string, unknown>;
  const values: Partial<typeof userProfiles.$inferInsert> = {};
  for (const key of PROFILE_TEXT_FIELDS) {
    const v = input[key];
    if (typeof v === "string" && !v.includes("\u0000")) values[key] = v.trim();
  }
  if (Array.isArray(input.preferences) && input.preferences.every((p) => typeof p === "string")) {
    values.preferences = input.preferences as string[];
  }

  const [saved] = await getDb()
    .update(userProfiles)
    .set({ ...values, updatedAt: sql`now()` })
    .where(eq(userProfiles.id, profile.id))
    .returning();
  return toProfileView(saved, await listWishlist(user.id));
});

export const deleteSellerAccount = guardDb(async (userId: string) => {
  const user = await findUserById(userId);
  if (!user) throw new Error("USER_NOT_FOUND");
  // Profile and wishlist go with it (FK cascade) — no manual UserProfile.deleteOne.
  await getDb().delete(users).where(eq(users.id, user.id));
  return { message: "Seller account deleted successfully" };
});

export const getSellerPublicProfile = guardDb(async (userId: string) => {
  const user = await findUserById(userId);
  if (!user) throw new Error("USER_NOT_FOUND");
  const profile = await findProfile(user.id);
  return {
    id: user.id,
    name: user.name,
    address: profile?.address ?? "",
    avatar: profile?.avatar ?? "",
  };
});

/** Active shops, id and public name only (the storefront search matches on it). */
export const listShopNames = guardDb(() =>
  getDb()
    .select({ id: users.id, name: users.name })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(and(eq(roles.name, "seller"), eq(users.isActive, true))),
);
