import { Hono } from "hono";
import {
  authenticate,
  injectInternalSecret,
} from "../middleware/authMiddleware";
import { Request } from "../utils/proxy";

const router = new Hono();
const BASE = process.env.INVENTORY_SERVICE_URL || process.env.PRODUCT_SERVICE_URL;

router.post("/", authenticate, (c) =>
  Request(c, `${BASE}/api/inventory`, "POST"),
);

router.get("/seller/:sellerId", authenticate, (c) => {
  const sellerId = c.req.param("sellerId");
  return Request(c, `${BASE}/api/inventory/seller/${sellerId}`, "GET");
});

router.get("/search", injectInternalSecret, (c) => {
  const name = c.req.query("name") ?? "";
  return Request(c, `${BASE}/api/inventory/search?name=${name}`, "GET");
});

router.get("/product/:productId", injectInternalSecret, (c) => {
  const productId = c.req.param("productId");
  return Request(c, `${BASE}/api/inventory/product/${productId}`, "GET");
});

router.get("/:inventoryId", authenticate, (c) => {
  const inventoryId = c.req.param("inventoryId");
  return Request(c, `${BASE}/api/inventory/${inventoryId}`, "GET");
});

router.put("/:inventoryId/quantity", authenticate, (c) => {
  const inventoryId = c.req.param("inventoryId");
  return Request(c, `${BASE}/api/inventory/${inventoryId}/quantity`, "PUT");
});

// No buy or restore routes: only payment-service may move stock, and it calls
// inventory-service directly.
router.post("/check", injectInternalSecret, (c) =>
  Request(c, `${BASE}/api/inventory/check`, "POST"),
);

router.delete("/:inventoryId", authenticate, (c) => {
  const inventoryId = c.req.param("inventoryId");
  return Request(c, `${BASE}/api/inventory/${inventoryId}`, "DELETE");
});

export default router;

