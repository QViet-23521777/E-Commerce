import { Hono } from "hono";
import {
  authenticate,
  injectInternalSecret,
  requireSelf,
  requireSelfInBody,
} from "../middleware/authMiddleware";
import { Request } from "../utils/proxy";

const router = new Hono();
const BASE = process.env.USER_SERVICE_URL;

// Both change the account, and verify answers with its tokens: its owner only.
router.post("/create", authenticate, requireSelfInBody, (c) =>
  Request(c, `${BASE}/api/sellers/create`, "POST"),
);

router.post("/verify", authenticate, requireSelfInBody, (c) =>
  Request(c, `${BASE}/api/sellers/verify`, "POST"),
);

router.get("/:userId/public", injectInternalSecret, (c) => {
  const userId = c.req.param("userId");
  return Request(c, `${BASE}/api/sellers/${userId}/public`, "GET");
});

router.get("/:userId", authenticate, requireSelf, (c) => {
  const userId = c.req.param("userId");
  return Request(c, `${BASE}/api/sellers/${userId}`, "GET");
});

router.put("/:userId", authenticate, requireSelf, (c) => {
  const userId = c.req.param("userId");
  return Request(c, `${BASE}/api/sellers/${userId}`, "PUT");
});

router.delete("/:userId", authenticate, requireSelf, (c) => {
  const userId = c.req.param("userId");
  return Request(c, `${BASE}/api/sellers/${userId}`, "DELETE");
});

export default router;

