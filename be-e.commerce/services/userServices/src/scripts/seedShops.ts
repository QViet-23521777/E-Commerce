/**
 * Seed 50 demo "shop" seller accounts into the users DB (ecommerce_users) and
 * emit a manifest the inventory seed reads to attach products to each shop.
 *
 * Idempotent: upserts users by their deterministic `shopNN@seed.shop` email and
 * upserts the matching profile, so re-running never duplicates and keeps the
 * same seller ids. Real accounts are untouched.
 *
 * Run (host, against dockerized Postgres on port 5433):
 *   cd be-e.commerce/services/userServices
 *   npm run seed:shops        # uses DATABASE_URL and SEED_SHOP_PASSWORD from .env
 */
import "dotenv/config";
import path from "node:path";
import fs from "node:fs";
import argon2 from "argon2";
import { sql } from "drizzle-orm";
import { closeDb, getDb } from "../db/client";
import { runMigrations } from "../db/migrate";
import { roles, userProfiles, users } from "../db/schema";
import { getRoleId } from "../services/role.services";

const SHOP_COUNT = 50;
const DATASETS_DIR = path.resolve(__dirname, "../../../../datasets");
export const MANIFEST_PATH = path.join(DATASETS_DIR, "seeded-shops.json");

// Deterministic name/address building blocks (index-driven, so re-runs are stable).
const ADJECTIVES = [
  "Nordic", "Golden", "Urban", "Coastal", "Velvet", "Copper", "Maple", "Crimson",
  "Azure", "Ivory", "Stone", "Amber", "Cedar", "Frost", "Harbor", "Lunar",
  "Sage", "Onyx", "Willow", "Cobalt", "Ember", "Birch", "Slate", "Pearl", "Aspen",
];
const NOUNS = [
  "Market", "Emporium", "Trading Co.", "Bazaar", "Goods", "Mercantile", "Supply",
  "Collective", "Boutique", "Depot", "Outfitters", "Workshop", "Warehouse", "Stores",
];
const STREETS = [
  "Le Loi", "Nguyen Hue", "Tran Hung Dao", "Hai Ba Trung", "Dong Khoi", "Pasteur",
  "Vo Van Tan", "Cach Mang Thang 8", "Ly Tu Trong", "Nam Ky Khoi Nghia",
];
const CITIES = [
  "District 1, Ho Chi Minh City", "Hoan Kiem, Hanoi", "Hai Chau, Da Nang",
  "Ninh Kieu, Can Tho", "Le Chan, Hai Phong",
];

const pad = (n: number) => String(n).padStart(2, "0");

const shopName = (i: number) =>
  `${ADJECTIVES[i % ADJECTIVES.length]} ${NOUNS[(i * 3) % NOUNS.length]}`;

const shopAddress = (i: number) =>
  `${10 + ((i * 7) % 240)} ${STREETS[i % STREETS.length]}, ${CITIES[i % CITIES.length]}`;

const shopPhone = (i: number) => `09${pad((i * 13) % 100)}${String(1000000 + i * 7919).slice(-7)}`;

const excluded = (column: string) => sql.raw(`excluded."${column}"`);

async function ensureSellerRole(): Promise<string> {
  const existing = await getRoleId("seller");
  if (existing) return existing;
  // was Role.create({ name: "seller", … })
  await getDb()
    .insert(roles)
    .values({ name: "seller", description: "Shop owner / seller" })
    .onConflictDoNothing({ target: roles.name });
  console.log("[seedShops] created missing 'seller' role");
  return (await getRoleId("seller"))!;
}

export type ShopManifestEntry = { sellerId: string; name: string; address: string; avatar: string };

export const seedShops = async (manifestPath: string = MANIFEST_PATH): Promise<ShopManifestEntry[]> => {
  const seedPassword = process.env.SEED_SHOP_PASSWORD;
  if (!seedPassword) throw new Error("SEED_SHOP_PASSWORD is not set in .env");

  const sellerRoleId = await ensureSellerRole();
  // Hash with argon2 — loginUser verifies with argon2.verify.
  const passwordHash = await argon2.hash(seedPassword);

  const shops = Array.from({ length: SHOP_COUNT }, (_, i) => {
    const email = `shop${pad(i + 1)}@seed.shop`;
    return {
      email,
      name: shopName(i),
      address: shopAddress(i),
      avatar: `https://i.pravatar.cc/150?u=${encodeURIComponent(email)}`,
      phone: shopPhone(i),
    };
  });

  const manifest = await getDb().transaction(async (tx) => {
    // was User.findOneAndUpdate({ email }, { $set: …, $setOnInsert: { password } }, { upsert: true }) × 50
    const saved = await tx
      .insert(users)
      .values(
        shops.map((s) => ({
          email: s.email,
          name: s.name.toLowerCase(),
          password: passwordHash,
          roleId: sellerRoleId,
          isActive: true,
          isVerified: true,
          twoFactorEnabled: false,
        })),
      )
      .onConflictDoUpdate({
        target: users.email,
        // password is not in the set: only written on insert, so re-runs don't churn the hash.
        set: {
          name: excluded("name"),
          roleId: excluded("role_id"),
          isActive: excluded("is_active"),
          isVerified: excluded("is_verified"),
          twoFactorEnabled: excluded("two_factor_enabled"),
          updatedAt: sql`now()`,
        },
      })
      .returning({ id: users.id, email: users.email });
    const idByEmail = new Map(saved.map((u) => [u.email, u.id]));

    // was UserProfile.findOneAndUpdate({ userId }, { $set: { address, avatar, phone } }, { upsert: true }) × 50
    await tx
      .insert(userProfiles)
      .values(
        shops.map((s) => ({
          userId: idByEmail.get(s.email)!,
          address: s.address,
          avatar: s.avatar,
          phone: s.phone,
        })),
      )
      .onConflictDoUpdate({
        target: userProfiles.userId,
        set: {
          address: excluded("address"),
          avatar: excluded("avatar"),
          phone: excluded("phone"),
          updatedAt: sql`now()`,
        },
      });

    return shops.map((s) => ({
      sellerId: idByEmail.get(s.email)!,
      name: s.name,
      address: s.address,
      avatar: s.avatar,
    }));
  });

  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return manifest;
};

if (require.main === module) {
  runMigrations()
    .then(() => seedShops())
    .then((manifest) => {
      console.log(`[seedShops] upserted ${manifest.length} shops → manifest at ${MANIFEST_PATH}`);
      console.log(`[seedShops] login: shop01@seed.shop … shop${SHOP_COUNT}@seed.shop / SEED_SHOP_PASSWORD from .env`);
    })
    .catch((err) => {
      console.error("[seedShops] error:", err);
      process.exitCode = 1;
    })
    .finally(closeDb);
}
