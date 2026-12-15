import { Hono } from "hono";
import { authenticate, requireSelf } from "../middleware/authMiddleware";
import { Request } from "../utils/proxy";

const router = new Hono();
const BASE = process.env.INVENTORY_SERVICE_URL || process.env.PRODUCT_SERVICE_URL;

router.get("/recommendations/:userId", authenticate, requireSelf, (c) => {
  const userId = c.req.param("userId");
  return Request(c, `${BASE}/api/redis/recommendations/${userId}`, "GET");
});

router.get("/recommendations-recent/:userId", authenticate, requireSelf, (c) => {
  const userId = c.req.param("userId");
  return Request(c, `${BASE}/api/redis/recommendations-recent/${userId}`, "GET");
});

router.post("/recommendations/:userId", authenticate, requireSelf, (c) => {
  const userId = c.req.param("userId");
  return Request(c, `${BASE}/api/redis/recommendations/${userId}`, "POST");
});

export default router;

