import { Hono } from "hono";
import {
  authenticate,
  checkAdminAuthorization,
  injectInternalSecret,
} from "../middleware/authMiddleware";
import { ipWhitelist } from "../middleware/ip.whitelist";
import { Request } from "../utils/proxy";

// Exactly the browser-facing tracking routes, each declared explicitly.
// tracking-service also serves /internal/* (shipment cancel); there is
// deliberately no catch-all here so that surface is never reachable.
const router = new Hono();

const base = () => `${process.env.TRACKING_SERVICE_URL}/api/tracking`;

// Path params are decoded by Hono; re-encode so a value like "..%2Finternal"
// cannot change the upstream path.
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const param = (c: { req: { param: (k: string) => string } }, k: string) =>
  encodeURIComponent(c.req.param(k));
const validId = (k: string) => async (c: any, next: any) =>
  SAFE_ID.test(c.req.param(k))
    ? next()
    : c.json({ success: false, message: "Not found" }, 404);

const adminChain = [
  authenticate,
  injectInternalSecret,
  ipWhitelist,
  checkAdminAuthorization,
] as const;

router.get("/orders/:orderId", authenticate, validId("orderId"), (c) =>
  Request(c, `${base()}/orders/${param(c, "orderId")}`, "GET"),
);

router.get("/hub/me", authenticate, (c) =>
  Request(c, `${base()}/hub/me`, "GET"),
);

router.post("/hub/scan", authenticate, (c) =>
  Request(c, `${base()}/hub/scan`, "POST"),
);

router.get("/admin/hubs", ...adminChain, (c) =>
  Request(c, `${base()}/admin/hubs`, "GET"),
);

router.get("/admin/staff", ...adminChain, (c) =>
  Request(c, `${base()}/admin/staff`, "GET"),
);

router.put("/admin/hub-staff/:userId", ...adminChain, validId("userId"), (c) =>
  Request(c, `${base()}/admin/hub-staff/${param(c, "userId")}`, "PUT"),
);

router.delete("/admin/hub-staff/:userId", ...adminChain, validId("userId"), (c) =>
  Request(c, `${base()}/admin/hub-staff/${param(c, "userId")}`, "DELETE"),
);

router.get("/shipper/me", authenticate, (c) =>
  Request(c, `${base()}/shipper/me`, "GET"),
);

router.post(
  "/shipper/orders/:orderId/location",
  authenticate,
  validId("orderId"),
  (c) => Request(c, `${base()}/shipper/orders/${param(c, "orderId")}/location`, "POST"),
);

router.post(
  "/shipper/orders/:orderId/complete",
  authenticate,
  validId("orderId"),
  (c) => Request(c, `${base()}/shipper/orders/${param(c, "orderId")}/complete`, "POST"),
);

router.put("/admin/shippers/:userId", ...adminChain, validId("userId"), (c) =>
  Request(c, `${base()}/admin/shippers/${param(c, "userId")}`, "PUT"),
);

router.delete("/admin/shippers/:userId", ...adminChain, validId("userId"), (c) =>
  Request(c, `${base()}/admin/shippers/${param(c, "userId")}`, "DELETE"),
);

router.post(
  "/admin/shipments/:orderId/simulate",
  ...adminChain,
  validId("orderId"),
  (c) =>
    Request(c, `${base()}/admin/shipments/${param(c, "orderId")}/simulate`, "POST"),
);

export default router;
