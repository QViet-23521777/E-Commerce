import { Hono } from "hono";
import { internalAuth } from "../middleware/internalAuth";
import { getAlsoBoughtProducts, getHomeRecommendations } from "../services/recommendation.service";

// The user comes from x-user-id, which only the gateway may set: hence the
// secret check, unlike the older routes of this service.
const router = new Hono();
router.use("*", internalAuth);

const limitOf = (raw: string | undefined, fallback: number, max: number) => {
  const n = Math.trunc(Number(raw));
  return n >= 1 ? Math.min(n, max) : fallback;
};

router.get("/home", async (c) => {
  const userId = c.req.header("x-user-id");
  if (!userId) return c.json({ success: false, message: "Unauthorized" }, 401);
  const result = await getHomeRecommendations(userId, limitOf(c.req.query("limit"), 12, 24));
  return c.json({ success: true, ...result });
});

router.get("/also-bought/:productId", async (c) => {
  const data = await getAlsoBoughtProducts(c.req.param("productId"), limitOf(c.req.query("limit"), 8, 20));
  return c.json({ success: true, data });
});

export default router;
