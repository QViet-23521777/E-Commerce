import { Context, Hono } from "hono";
import { authenticate, injectInternalSecret } from "../middleware/authMiddleware";
import { Request } from "../utils/proxy";

const router = new Hono();
const BASE = process.env.INVENTORY_SERVICE_URL || process.env.PRODUCT_SERVICE_URL;

const limitQuery = (c: Context) => {
  const limit = c.req.query("limit");
  return limit === undefined ? "" : `?limit=${encodeURIComponent(limit)}`;
};

// Whose recommendations: the token's user, never a value from the URL.
router.get("/home", authenticate, (c) =>
  Request(c, `${BASE}/api/recommendations/home${limitQuery(c)}`, "GET"),
);

router.get("/also-bought/:productId", injectInternalSecret, (c) => {
  const productId = encodeURIComponent(c.req.param("productId"));
  return Request(c, `${BASE}/api/recommendations/also-bought/${productId}${limitQuery(c)}`, "GET");
});

export default router;
