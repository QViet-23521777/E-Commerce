/**
 * Seed ~20 products per shop (status=approved) into the inventory DB
 * (Postgres `ecommerce_inventory`) from the committed DummyJSON catalogue, and
 * create an inventory listing linking each product to its owning shop.
 *
 * Reads the shop manifest produced by userServices `seedShops.ts`. Products may
 * repeat across shops (each shop gets its own product rows). Ratings + a few
 * sample reviews come from the dataset.
 *
 * Idempotent + non-destructive: before seeding it deletes ONLY the products and
 * listings owned by the manifest's seed shops; real data is untouched.
 *
 * Run AFTER seedShops.ts (host, against dockerized Postgres on port 5433):
 *   cd be-e.commerce/services/inventoryServices
 *   npm run seed:shops        # uses DATABASE_URL from .env
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { inArray } from "drizzle-orm";
import { closeDb, getDb } from "../db/client";
import { runMigrations } from "../db/migrate";
import { inventories, productReviews, products } from "../db/schema";
import { normalizeQuery } from "../services/product.services";
import { redisService } from "../services/redis.service";

const DATASETS_DIR = path.resolve(__dirname, "../../../../datasets");
const MANIFEST_PATH = path.join(DATASETS_DIR, "seeded-shops.json");
const DATASET_PATH = path.join(DATASETS_DIR, "dummyjson-products.json");

const USD_TO_VND = 25000;
const MIN_PER_SHOP = 18;
const MAX_PER_SHOP = 22;
const BATCH = 500;

type Shop = { sellerId: string; name: string; address: string; avatar: string };
type DatasetReview = {
  rating: number;
  comment: string;
  date: string;
  reviewerName: string;
};
type DatasetProduct = {
  title: string;
  description: string;
  price: number; // USD
  discountPercentage?: number;
  rating?: number;
  category?: string;
  thumbnail?: string;
  images?: string[];
  reviews?: DatasetReview[];
};

// DummyJSON category → the storefront's TYPE_OPTIONS.
const CATEGORY_MAP: Record<string, string> = {
  "kitchen-accessories": "Kitchenware",
  groceries: "Kitchenware",
  "home-decoration": "Decor",
  furniture: "Decor",
  laptops: "Electronics",
  smartphones: "Electronics",
  tablets: "Electronics",
  "mobile-accessories": "Electronics",
  "mens-watches": "Electronics",
  "womens-watches": "Electronics",
  "mens-shirts": "Fashion",
  tops: "Fashion",
  "womens-dresses": "Fashion",
  "mens-shoes": "Fashion",
  "womens-shoes": "Fashion",
  "womens-bags": "Fashion",
  sunglasses: "Fashion",
  "womens-jewellery": "Fashion",
  fragrances: "Fashion",
  beauty: "Fashion",
  "skin-care": "Fashion",
};
const mapType = (c?: string) => (c && CATEGORY_MAP[c]) || "Other";

// Deterministic RNG (mulberry32) so a given seed gives stable output.
const mulberry32 = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

function readJson<T>(p: string, label: string): T {
  if (!fs.existsSync(p)) {
    throw new Error(
      `missing ${label}: ${p}` + (label === "shop manifest" ? " — run userServices seed:shops first" : ""),
    );
  }
  return JSON.parse(fs.readFileSync(p, "utf-8")) as T;
}

const clampRating = (r: unknown) => Math.max(0, Math.min(5, Number(r) || 0));

export const seedShopProducts = async (
  opts: { manifestPath?: string; datasetPath?: string } = {},
): Promise<{ products: number; inventories: number }> => {
  const shops = readJson<Shop[]>(opts.manifestPath ?? MANIFEST_PATH, "shop manifest");
  const dataset = readJson<DatasetProduct[]>(opts.datasetPath ?? DATASET_PATH, "product dataset");
  if (!Array.isArray(shops) || shops.length === 0) throw new Error("Empty shop manifest");
  if (!Array.isArray(dataset) || dataset.length === 0) throw new Error("Empty product dataset");

  // Created per call (was module-level): a second run in the same process gives the same data.
  const rng = mulberry32(20260530);
  const randInt = (min: number, max: number) => Math.floor(rng() * (max - min + 1)) + min;

  // Seller ids are user-service uuids (strings).
  const sellerIds = shops.map((s) => s.sellerId);

  // Build product rows, with parallel owner and review lists to attach after insert.
  const productRows: (typeof products.$inferInsert)[] = [];
  const owners: { sellerId: string; quantity: number; name: string }[] = [];
  const reviewsOf: DatasetReview[][] = [];

  for (let s = 0; s < shops.length; s++) {
    const sellerId = sellerIds[s];
    const count = randInt(MIN_PER_SHOP, MAX_PER_SHOP);
    for (let k = 0; k < count; k++) {
      const tpl = dataset[randInt(0, dataset.length - 1)];
      const jitter = 0.95 + rng() * 0.1; // ±5%
      const price = Math.max(1000, Math.round(tpl.price * USD_TO_VND * jitter));
      const reviews = tpl.reviews ?? [];
      const name = tpl.title;

      productRows.push({
        name,
        normalize: normalizeQuery(name),
        description: tpl.description,
        price,
        sale: Math.round(tpl.discountPercentage ?? 0),
        imageUrl: tpl.thumbnail || tpl.images?.[0] || "",
        type: mapType(tpl.category),
        point: randInt(0, 100),
        numPurchases: randInt(0, 5000),
        status: "approved",
        rating: clampRating(tpl.rating),
        numReviews: reviews.length,
      });
      reviewsOf.push(reviews);
      owners.push({ sellerId, quantity: randInt(5, 200), name });
    }
  }

  return getDb().transaction(async (tx) => {
    // Scoped clean: only seed-shop listings and their products (reviews cascade).
    // was Inventory.find + deleteMany + Product.deleteMany
    const removed = await tx
      .delete(inventories)
      .where(inArray(inventories.sellerId, sellerIds))
      .returning({ productId: inventories.productId });
    const ownedProductIds = [...new Set(removed.map((r) => r.productId))];
    for (let i = 0; i < ownedProductIds.length; i += BATCH) {
      await tx.delete(products).where(inArray(products.id, ownedProductIds.slice(i, i + BATCH)));
    }

    let inserted = 0;
    let listed = 0;
    for (let i = 0; i < productRows.length; i += BATCH) {
      // RETURNING of a multi-row INSERT comes back in VALUES order → zip by index.
      const ids = await tx
        .insert(products)
        .values(productRows.slice(i, i + BATCH))
        .returning({ id: products.id });
      inserted += ids.length;

      const reviewRows = ids.flatMap(({ id }, j) =>
        reviewsOf[i + j].map((r) => ({
          productId: id,
          author: r.reviewerName,
          rating: Math.round(clampRating(r.rating)),
          text: r.comment ?? "",
          date: new Date(r.date),
        })),
      );
      if (reviewRows.length > 0) await tx.insert(productReviews).values(reviewRows);

      const listingRows = ids.map(({ id }, j) => ({
        name: owners[i + j].name,
        sellerId: owners[i + j].sellerId,
        productId: id,
        quantity: owners[i + j].quantity,
      }));
      const invIds = await tx.insert(inventories).values(listingRows).returning({ id: inventories.id });
      listed += invIds.length;
    }
    return { products: inserted, inventories: listed };
  });
};

if (require.main === module) {
  runMigrations()
    .then(() => seedShopProducts())
    .then(({ products: p, inventories: n }) => {
      console.log(`[seedShopProducts] inserted ${p} products`);
      console.log(`[seedShopProducts] inserted ${n} inventory listings`);
    })
    .catch((err) => {
      console.error("[seedShopProducts] error:", err);
      process.exitCode = 1;
    })
    // product.services opens an ioredis client at import; close it too or the
    // process never exits.
    .finally(() => Promise.all([closeDb(), redisService.disconnect().catch(() => {})]));
}
