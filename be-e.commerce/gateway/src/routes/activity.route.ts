import { Hono } from "hono";
import {
  authenticate,
  injectInternalSecret,
  requireSelf,
  requireSelfInBody,
} from "../middleware/authMiddleware";
import { Request } from "../utils/proxy";

const router = new Hono();
const BASE = process.env.ACTIVITY_SERVICE_URL;

router.post("/", authenticate, requireSelfInBody, (c) =>
  Request(c, `${BASE}/api/activities`, "POST"),
);

router.post("/flush/:userId", authenticate, requireSelf, (c) => {
  const userId = c.req.param("userId");
  return Request(c, `${BASE}/api/activities/flush/${userId}`, "POST");
});

router.get("/queue/:userId", authenticate, requireSelf, (c) => {
  const userId = c.req.param("userId");
  return Request(c, `${BASE}/api/activities/queue/${userId}`, "GET");
});

router.get("/history/:userId", authenticate, requireSelf, (c) => {
  const userId = c.req.param("userId");
  return Request(c, `${BASE}/api/activities/history/${userId}`, "GET");
});

router.get("/recent/:userId", authenticate, requireSelf, (c) => {
  const userId = c.req.param("userId");
  return Request(c, `${BASE}/api/activities/recent/${userId}`, "GET");
});

// "Customers also bought" — public co-purchase recommendation for a product.
router.get("/also-bought/:productId", injectInternalSecret, (c) => {
  const productId = c.req.param("productId");
  const limit = c.req.query("limit") ?? "8";
  return Request(
    c,
    `${BASE}/api/activities/also-bought/${productId}?limit=${limit}`,
    "GET",
  );
});

router.delete("/queue/:userId", authenticate, requireSelf, (c) => {
  const userId = c.req.param("userId");
  return Request(c, `${BASE}/api/activities/queue/${userId}`, "DELETE");
});

export default router;
