import { Hono } from "hono";
import {
  authenticateStaff,
  injectInternalSecret,
} from "../middleware/authMiddleware";
import { Request } from "../utils/proxy";
import { param, validId } from "./tracking.route";

// Everything a hub worker or a shipper can call. Each portal takes only tokens
// of its own role, and authenticate() refuses those tokens everywhere else.

const users = () => `${process.env.USER_SERVICE_URL}/api/staff`;
const tracking = () => `${process.env.TRACKING_SERVICE_URL}/api/tracking`;

/** The four account routes both portals share. */
const accountRoutes = (portal: "hub" | "shipper", auth: ReturnType<typeof authenticateStaff>) => {
  const router = new Hono();
  for (const action of ["login", "refresh-token"]) {
    router.post(`/${action}`, injectInternalSecret, (c) =>
      Request(c, `${users()}/${portal}/${action}`, "POST"),
    );
  }
  for (const action of ["logout", "change-password"]) {
    router.post(`/${action}`, auth, (c) =>
      Request(c, `${users()}/${portal}/${action}`, "POST"),
    );
  }
  return router;
};

const hub = authenticateStaff("hub_staff");
export const hubRoutes = accountRoutes("hub", hub);

hubRoutes.get("/me", hub, (c) => Request(c, `${tracking()}/hub/me`, "GET"));
hubRoutes.post("/scan", hub, (c) => Request(c, `${tracking()}/hub/scan`, "POST"));

const shipper = authenticateStaff("shipper");
export const shipperRoutes = accountRoutes("shipper", shipper);

shipperRoutes.get("/me", shipper, (c) => Request(c, `${tracking()}/shipper/me`, "GET"));
for (const action of ["location", "complete"]) {
  shipperRoutes.post(`/orders/:orderId/${action}`, shipper, validId("orderId"), (c) =>
    Request(c, `${tracking()}/shipper/orders/${param(c, "orderId")}/${action}`, "POST"),
  );
}
