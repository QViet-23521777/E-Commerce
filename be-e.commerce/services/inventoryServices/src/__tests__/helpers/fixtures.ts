import { getDb } from "../../db/client";
import { inventories, productReviews, products } from "../../db/schema";

type ProductInsert = typeof products.$inferInsert;
type ReviewInsert = typeof productReviews.$inferInsert;

let seq = 0;

/** An approved product (override anything). */
export const makeProduct = async (over: Partial<ProductInsert> = {}) => {
  seq += 1;
  const name = over.name ?? `Product ${seq}`;
  const [row] = await getDb()
    .insert(products)
    .values({
      name,
      normalize: name.toLowerCase(),
      description: "d",
      price: 1000,
      status: "approved",
      ...over,
    })
    .returning();
  return row;
};

/** A seller listing for `productId`. */
export const makeInventory = async (productId: string, sellerId = "s1", quantity = 10) => {
  const [row] = await getDb()
    .insert(inventories)
    .values({ productId, sellerId, quantity, name: `listing ${productId.slice(-4)}` })
    .returning();
  return row;
};

/** A review on `productId`. */
export const makeReview = async (productId: string, over: Partial<ReviewInsert> = {}) => {
  const [row] = await getDb()
    .insert(productReviews)
    .values({ productId, author: "a", rating: 4, text: "t", ...over })
    .returning();
  return row;
};
