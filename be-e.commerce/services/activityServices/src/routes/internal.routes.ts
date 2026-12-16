import { Hono } from "hono";
import { internalAuth } from "../middleware/internalAuth";
import { eraseUser } from "../services/activity.services";
import { getSignals } from "../services/activity.store";
import { redisService } from "../services/redis.service";

// Service-to-service only: the gateway has no route here.
const internalRoutes = new Hono();
internalRoutes.use("*", internalAuth);

internalRoutes.get("/signals/:userId", async (c) => {
  const userId = c.req.param("userId");
  try {
    const signals = await getSignals(userId);
    // MoMo/VNPay purchases wait in the queue until the next flush; a buyer must
    // not be offered the product again meanwhile.
    const queued = redisService.getQueue(userId).flatMap((e) => (e.activity === "buy" && e.productId) || []);
    return c.json({ ...signals, purchased: [...new Set([...signals.purchased, ...queued])] });
  } catch (error) {
    console.error("[signals] failed:", error instanceof Error ? error.message : error);
    return c.json({ success: false, message: "Lỗi khi lấy tín hiệu" }, 500);
  }
});

// user-service calls this before it deletes an account.
internalRoutes.delete("/users/:userId", async (c) => {
  try {
    return c.json({ success: true, erased: await eraseUser(c.req.param("userId")) });
  } catch (error) {
    console.error("[erase] failed:", error instanceof Error ? error.message : error);
    return c.json({ success: false, message: "Lỗi khi xoá lịch sử" }, 500);
  }
});

export default internalRoutes;
