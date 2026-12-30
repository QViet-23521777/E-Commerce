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

/** Messages: the same routes for both portals. */
const chatRoutes = (router: Hono, portal: "hub" | "shipper", auth: ReturnType<typeof authenticateStaff>) => {
  const chats = `/${portal}/chats`;
  router.get("/chats", auth, (c) => Request(c, `${tracking()}${chats}`, "GET"));
  router.post("/chats", auth, (c) => Request(c, `${tracking()}${chats}`, "POST"));
  router.get("/chats/:id", auth, validId("id"), (c) => Request(c, `${tracking()}${chats}/${param(c, "id")}`, "GET"));
  for (const action of ["messages", "read"]) {
    router.post(`/chats/:id/${action}`, auth, validId("id"), (c) =>
      Request(c, `${tracking()}${chats}/${param(c, "id")}/${action}`, "POST"),
    );
  }
};

const hub = authenticateStaff("hub_staff");
export const hubRoutes = accountRoutes("hub", hub);
chatRoutes(hubRoutes, "hub", hub);

hubRoutes.get("/me", hub, (c) => Request(c, `${tracking()}/hub/me`, "GET"));
hubRoutes.post("/scan", hub, (c) => Request(c, `${tracking()}/hub/scan`, "POST"));
hubRoutes.post("/scans", hub, (c) => Request(c, `${tracking()}/hub/scans`, "POST"));
hubRoutes.get("/agent-notes", hub, (c) => Request(c, `${tracking()}/hub/agent-notes`, "GET"));
hubRoutes.get("/drivers", hub, (c) => Request(c, `${tracking()}/hub/drivers`, "GET"));
hubRoutes.get("/drivers/:userId/log", hub, validId("userId"), (c) =>
  Request(c, `${tracking()}/hub/drivers/${param(c, "userId")}/log`, "GET"),
);
hubRoutes.post("/drivers/:userId/ask", hub, validId("userId"), (c) =>
  Request(c, `${tracking()}/hub/drivers/${param(c, "userId")}/ask`, "POST"),
);
hubRoutes.post("/dispatches", hub, (c) => Request(c, `${tracking()}/hub/dispatches`, "POST"));
for (const action of ["cancel", "retry", "handover"]) {
  hubRoutes.post(`/dispatches/:id/${action}`, hub, validId("id"), (c) =>
    Request(c, `${tracking()}/hub/dispatches/${param(c, "id")}/${action}`, "POST"),
  );
}
hubRoutes.patch("/shipments/:orderId/transport", hub, validId("orderId"), (c) =>
  Request(c, `${tracking()}/hub/shipments/${param(c, "orderId")}/transport`, "PATCH"),
);

const shipper = authenticateStaff("shipper");
export const shipperRoutes = accountRoutes("shipper", shipper);
chatRoutes(shipperRoutes, "shipper", shipper);

shipperRoutes.get("/me", shipper, (c) => Request(c, `${tracking()}/shipper/me`, "GET"));
for (const action of ["location", "complete", "picked-up", "arrived"]) {
  shipperRoutes.post(`/orders/:orderId/${action}`, shipper, validId("orderId"), (c) =>
    Request(c, `${tracking()}/shipper/orders/${param(c, "orderId")}/${action}`, "POST"),
  );
}

shipperRoutes.post("/trip", shipper, (c) => Request(c, `${tracking()}/shipper/trip`, "POST"));
shipperRoutes.put("/duty", shipper, (c) => Request(c, `${tracking()}/shipper/duty`, "PUT"));
shipperRoutes.patch("/profile", shipper, (c) => Request(c, `${tracking()}/shipper/profile`, "PATCH"));
shipperRoutes.post("/location", shipper, (c) => Request(c, `${tracking()}/shipper/location`, "POST"));
shipperRoutes.post("/route", shipper, (c) => Request(c, `${tracking()}/shipper/route`, "POST"));
shipperRoutes.get("/agent-asks", shipper, (c) => Request(c, `${tracking()}/shipper/agent-asks`, "GET"));
shipperRoutes.get("/offer", shipper, (c) => Request(c, `${tracking()}/shipper/offer`, "GET"));
for (const action of ["accept", "decline"]) {
  shipperRoutes.post(`/offers/:id/${action}`, shipper, validId("id"), (c) =>
    Request(c, `${tracking()}/shipper/offers/${param(c, "id")}/${action}`, "POST"),
  );
}
shipperRoutes.post("/parcels", shipper, (c) => Request(c, `${tracking()}/shipper/parcels`, "POST"));
shipperRoutes.get("/log", shipper, (c) => Request(c, `${tracking()}/shipper/log`, "GET"));
shipperRoutes.get("/areas", shipper, (c) => Request(c, `${tracking()}/shipper/areas`, "GET"));
shipperRoutes.get("/requests", shipper, (c) => Request(c, `${tracking()}/shipper/requests`, "GET"));
shipperRoutes.post("/requests", shipper, (c) => Request(c, `${tracking()}/shipper/requests`, "POST"));
shipperRoutes.post("/requests/:id/withdraw", shipper, validId("id"), (c) =>
  Request(c, `${tracking()}/shipper/requests/${param(c, "id")}/withdraw`, "POST"),
);
