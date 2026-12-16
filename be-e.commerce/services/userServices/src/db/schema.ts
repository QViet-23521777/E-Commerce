import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

const ROLE_NAMES = ["user", "seller", "admin", "superadmin", "hub_staff", "shipper"] as const;
export type RoleName = (typeof ROLE_NAMES)[number];
const INVITE_STATUSES = ["pending", "approved", "expired"] as const;

// A saved delivery address. `id` is a client-generated number so the storefront
// can manage the list locally; the whole array is replaced on save.
export interface SavedAddress {
  id: number;
  label: string;
  name: string;
  line1: string;
  line2?: string;
  city: string;
  zip: string;
  country: string;
  phone: string;
  isDefault: boolean;
}

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);
const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    // DB clock (same as defaultNow), not the app clock.
    .$onUpdate(() => sql`now()`),
});

export const roles = pgTable(
  "roles",
  {
    id: id(),
    name: text("name", { enum: ROLE_NAMES }).notNull().unique(),
    description: text("description"),
    ...timestamps(),
  },
  (t) => [
    check("roles_name_valid", sql`${t.name} in ('user','seller','admin','superadmin','hub_staff','shipper')`),
  ],
);

// One row per (role, action) — was two parallel arrays actionCode[] / actionName[] (B3).
export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    actionCode: text("action_code").notNull(),
    actionName: text("action_name").notNull(),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.actionCode] })],
);

export const users = pgTable(
  "users",
  {
    id: id(),
    // Stored trimmed + lower-case (Mongoose `lowercase: true`).
    name: text("name").notNull(),
    // Stored trimmed + lower-case (B8).
    email: text("email").notNull().unique(),
    password: text("password").notNull(),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id),
    walletId: text("wallet_id"),
    refreshToken: text("refresh_token"),
    isActive: boolean("is_active").notNull().default(true),
    isVerified: boolean("is_verified").notNull().default(false),
    // Mongo fields `Token` / `TokenExpiredAt`.
    token: text("token"),
    tokenExpiredAt: timestamp("token_expired_at", { withTimezone: true }),
    otp: text("otp"),
    // True only between confirming a password-reset OTP and using the reset token.
    resetVerified: boolean("reset_verified").notNull().default(false),
    // Admin 2FA only: when the OTP stops working and how many wrong guesses it has had.
    otpExpiresAt: timestamp("otp_expires_at", { withTimezone: true }),
    otpAttempts: integer("otp_attempts").notNull().default(0),
    twoFactorEnabled: boolean("two_factor_enabled").notNull().default(true),
    ...timestamps(),
  },
  (t) => [index("users_wallet_id_idx").on(t.walletId)],
);

export const userProfiles = pgTable("user_profiles", {
  id: id(),
  // Unique: exactly one profile per user (B2).
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  walletId: text("wallet_id"),
  avatar: text("avatar"),
  phone: text("phone"),
  address: text("address"),
  preferences: text("preferences").array().notNull().default(sql`'{}'::text[]`),
  searchHistory: text("search_history").array().notNull().default(sql`'{}'::text[]`),
  addresses: jsonb("addresses").$type<SavedAddress[]>().notNull().default([]),
  ...timestamps(),
});

// Was UserProfile.productId[].
export const userWishlist = pgTable(
  "user_wishlist",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    productId: text("product_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.productId] })],
);

export const adminInvites = pgTable(
  "admin_invites",
  {
    id: id(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    // sha256 of the token mailed to the invitee.
    token: text("token").notNull().unique(),
    status: text("status", { enum: INVITE_STATUSES }).notNull().default("pending"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ipCreatedBy: text("ip_created_by"),
    expiredAt: timestamp("expired_at", { withTimezone: true }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    check("admin_invites_status_valid", sql`${t.status} in ('pending','approved','expired')`),
  ],
);
