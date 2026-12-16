import { Context, Hono } from "hono";
import {
  authenticate,
  injectInternalSecret,
  checkAdminAuthorization,
} from "../middleware/authMiddleware";
import { Request } from "../utils/proxy";

const router = new Hono();
const BASE = process.env.INVENTORY_SERVICE_URL || process.env.PRODUCT_SERVICE_URL;

router.get("/search", injectInternalSecret, (c) => {
  // Forward the full query string so storefront filters (type, price range,
  // rating, in-stock, sort, page) all reach the inventory service intact.
  const search = new URL(c.req.url).search; // includes leading "?" or ""
  return Request(c, `${BASE}/api/products/search${search}`, "GET");
});

// limit and cursor of the "top" lists.
const query = (c: Context) => new URL(c.req.url).search;

router.get("/top/purchases", injectInternalSecret, (c) =>
  Request(c, `${BASE}/api/products/top/purchases${query(c)}`, "GET"),
);
router.get("/top/sale", injectInternalSecret, (c) =>
  Request(c, `${BASE}/api/products/top/sale${query(c)}`, "GET"),
);
router.get("/top/point", injectInternalSecret, (c) =>
  Request(c, `${BASE}/api/products/top/point${query(c)}`, "GET"),
);
router.get("/top/list-type", injectInternalSecret, (c) =>
  Request(c, `${BASE}/api/products/top/list-type${query(c)}`, "GET"),
);
router.get("/top/type/:type", injectInternalSecret, (c) => {
  const type = c.req.param("type");
  return Request(c, `${BASE}/api/products/top/type/${type}${query(c)}`, "GET");
});

router.post("/", authenticate, (c) =>
  Request(c, `${BASE}/api/products`, "POST"),
);

router.post("/:productId/reviews", authenticate, (c) => {
  const productId = c.req.param("productId");
  return Request(c, `${BASE}/api/products/${productId}/reviews`, "POST");
});

// ── Review replies & moderation ──────────────────────────────────────────────
// Seller's own product reviews (seller identity = x-user-id, forwarded).
router.get("/reviews/seller", authenticate, (c) =>
  Request(c, `${BASE}/api/products/reviews/seller`, "GET"),
);
// Admin moderation queue.
router.get("/reviews/reported", authenticate, checkAdminAuthorization, (c) =>
  Request(c, `${BASE}/api/products/reviews/reported`, "GET"),
);
// Seller replies to a review on one of their products.
router.post("/:productId/reviews/:reviewId/reply", authenticate, (c) => {
  const { productId, reviewId } = c.req.param();
  return Request(
    c,
    `${BASE}/api/products/${productId}/reviews/${reviewId}/reply`,
    "POST",
  );
});
// Admin hides/unhides a review.
router.patch(
  "/:productId/reviews/:reviewId/moderate",
  authenticate,
  checkAdminAuthorization,
  (c) => {
    const { productId, reviewId } = c.req.param();
    return Request(
      c,
      `${BASE}/api/products/${productId}/reviews/${reviewId}/moderate`,
      "PATCH",
    );
  },
);
// Any signed-in buyer flags a review for moderation.
router.post("/:productId/reviews/:reviewId/report", authenticate, (c) => {
  const { productId, reviewId } = c.req.param();
  return Request(
    c,
    `${BASE}/api/products/${productId}/reviews/${reviewId}/report`,
    "POST",
  );
});

// Only a real id goes through: inventory-service has admin lists right next to
// this route (/moderation, /stats) that any other word would reach.
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

router.get("/:productId", injectInternalSecret, (c) => {
  const productId = c.req.param("productId");
  if (!UUID.test(productId)) return c.json({ success: false, message: "Product does not exists" }, 404);
  return Request(c, `${BASE}/api/products/${productId}`, "GET");
});

export default router;
