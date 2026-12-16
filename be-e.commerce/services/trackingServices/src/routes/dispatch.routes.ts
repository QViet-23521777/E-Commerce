import { Context, Hono } from "hono";
import { handOver, markArrived, markPickedUp, noteTransport } from "../dispatch/custody";
import { saveDriverLocation, setDuty, updateProfile } from "../dispatch/drivers";
import { acceptOffer, cancelDispatch, createDispatch, declineOffer, retryDispatch } from "../dispatch/engine";
import { adminDrivers, adminLegs, adminLog, currentOffer, driverCard, driverLog, hubDriverLog, hubDrivers } from "../dispatch/views";
import { ScanError } from "../services/shipments";
import { answer, bodyOf, requireAdmin, userId } from "./http";

// Hubs finding someone to carry parcels, drivers answering, admins watching.
// Mounted inside trackingRoutes, which already requires a signed-in user.
const routes = new Hono();

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const NOT_FOUND = "Không tìm thấy lượt giao việc";
const GONE = "Đơn này đã chuyển cho người khác";

/** The `:id` of the path; a value that is no uuid never reaches the database. */
const idOf = (c: Context, status: number, message: string): string => {
  const id = c.req.param("id")!;
  if (!UUID.test(id)) throw new ScanError(status, message);
  return id;
};

const idList = (v: unknown): string[] => {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x.length > 0 && x.length <= 128 && !x.includes("\0"))) {
    throw new ScanError(400, "Danh sách kiện không hợp lệ");
  }
  return v;
};

/** Undefined stays undefined; any other non-string is a 400. */
const textOrNothing = (v: unknown): string | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || v.includes("\0")) throw new ScanError(400, "Dữ liệu gửi lên không hợp lệ");
  return v;
};

// Hub staff
routes.get("/hub/drivers", answer((c) => hubDrivers(userId(c))));
routes.get("/hub/drivers/:userId/log", answer((c) => hubDriverLog(userId(c), c.req.param("userId")!)));
routes.post(
  "/hub/dispatches",
  answer(async (c) => {
    const body = await bodyOf(c);
    return createDispatch(userId(c), idList(body.orderIds), textOrNothing(body.driverId));
  }, 201),
);
routes.post("/hub/dispatches/:id/cancel", answer((c) => cancelDispatch(userId(c), idOf(c, 404, NOT_FOUND))));
routes.post("/hub/dispatches/:id/retry", answer((c) => retryDispatch(userId(c), idOf(c, 404, NOT_FOUND))));
routes.post(
  "/hub/dispatches/:id/handover",
  answer(async (c) => {
    const body = await bodyOf(c);
    const orderIds = body.orderIds === undefined ? undefined : idList(body.orderIds);
    return handOver(userId(c), idOf(c, 404, NOT_FOUND), orderIds);
  }),
);
routes.patch(
  "/hub/shipments/:orderId/transport",
  answer(async (c) => {
    const body = await bodyOf(c);
    return noteTransport(userId(c), c.req.param("orderId")!, {
      company: textOrNothing(body.company),
      ref: textOrNothing(body.ref),
    });
  }),
);

// Drivers
routes.put(
  "/shipper/duty",
  answer(async (c) => {
    const { on } = await bodyOf(c);
    if (typeof on !== "boolean") throw new ScanError(400, "Thiếu trạng thái nhận việc");
    await setDuty(userId(c), on);
    return driverCard(userId(c));
  }),
);
routes.patch(
  "/shipper/profile",
  answer(async (c) => {
    const body = await bodyOf(c);
    await updateProfile(userId(c), {
      code: textOrNothing(body.code),
      plate: textOrNothing(body.plate),
      vehicleType: textOrNothing(body.vehicleType),
    });
    return driverCard(userId(c));
  }),
);
routes.post(
  "/shipper/location",
  answer(async (c) => {
    const body = await bodyOf(c);
    await saveDriverLocation(userId(c), body as { lat: number; lng: number; accuracy?: number });
  }),
);
routes.get("/shipper/offer", answer((c) => currentOffer(userId(c))));
routes.post("/shipper/offers/:id/accept", answer((c) => acceptOffer(idOf(c, 409, GONE), userId(c))));
routes.post("/shipper/offers/:id/decline", answer((c) => declineOffer(idOf(c, 409, GONE), userId(c))));
routes.post("/shipper/orders/:orderId/picked-up", answer((c) => markPickedUp(c.req.param("orderId")!, userId(c))));
routes.post("/shipper/orders/:orderId/arrived", answer((c) => markArrived(c.req.param("orderId")!, userId(c))));
routes.get("/shipper/log", answer((c) => driverLog(userId(c))));

// Admins
routes.get("/admin/drivers", requireAdmin, answer(() => adminDrivers()));
routes.get("/admin/legs", requireAdmin, answer(() => adminLegs()));
routes.get("/admin/log", requireAdmin, answer(() => adminLog()));

export default routes;
