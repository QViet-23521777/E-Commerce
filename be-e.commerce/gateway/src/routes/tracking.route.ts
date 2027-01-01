import { Hono } from "hono";
import {
  authenticate,
  checkAdminAuthorization,
  injectInternalSecret,
} from "../middleware/authMiddleware";
import { ipWhitelist } from "../middleware/ip.whitelist";
import { Request } from "../utils/proxy";

// Exactly the buyer and admin tracking routes, each declared explicitly. What
// hub workers and shippers use is in staff.route.ts.
// tracking-service also serves /internal/* (shipment cancel); there is
// deliberately no catch-all here so that surface is never reachable.
const router = new Hono();

const base = () => `${process.env.TRACKING_SERVICE_URL}/api/tracking`;

// Path params are decoded by Hono; re-encode so a value like "..%2Finternal"
// cannot change the upstream path.
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
export const param = (c: { req: { param: (k: string) => string } }, k: string) =>
  encodeURIComponent(c.req.param(k));
export const validId = (k: string) => async (c: any, next: any) =>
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

// The road from the shipper to the buyer, while they are on the way to this order.
router.get("/orders/:orderId/way", authenticate, validId("orderId"), (c) =>
  Request(c, `${base()}/orders/${param(c, "orderId")}/way`, "GET"),
);

// The buyer choosing when to receive a parcel that could not be handed over.
router.put("/orders/:orderId/redelivery", authenticate, validId("orderId"), (c) =>
  Request(c, `${base()}/orders/${param(c, "orderId")}/redelivery`, "PUT"),
);

// The buyer writing to whoever is bringing their order.
router.get("/orders/:orderId/chat", authenticate, validId("orderId"), (c) =>
  Request(c, `${base()}/orders/${param(c, "orderId")}/chat`, "GET"),
);
for (const path of ["chat", "chat/read"]) {
  router.post(`/orders/:orderId/${path}`, authenticate, validId("orderId"), (c) =>
    Request(c, `${base()}/orders/${param(c, "orderId")}/${path}`, "POST"),
  );
}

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

for (const list of ["drivers", "legs", "log", "staffing"]) {
  router.get(`/admin/${list}`, ...adminChain, (c) => Request(c, `${base()}/admin/${list}`, "GET"));
}

router.get("/admin/requests", ...adminChain, (c) => {
  const status = c.req.query("status");
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return Request(c, `${base()}/admin/requests${qs}`, "GET");
});

for (const action of ["approve", "reject"]) {
  router.post(`/admin/requests/:id/${action}`, ...adminChain, validId("id"), (c) =>
    Request(c, `${base()}/admin/requests/${param(c, "id")}/${action}`, "POST"),
  );
}

export default router;
