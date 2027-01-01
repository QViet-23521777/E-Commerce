import { Context, Hono } from "hono";
import { handOver, markArrived, markPickedUp, noteTransport, reportParcels, scanMany } from "../dispatch/custody";
import { saveDriverLocation, setDuty, updateProfile } from "../dispatch/drivers";
import { acceptOffer, cancelDispatch, createDispatch, declineOffer, retryDispatch, whyOf } from "../dispatch/engine";
import { adminDrivers, adminLegs, adminLog, currentOffer, driverCard, driverLog, hubDriverLog, hubDrivers } from "../dispatch/views";
import { askDriver, driverAsks, hubNotes } from "../dispatch/agent";
import { createRequest, decideRequest, isRequestStatus, listRequests, withdrawRequest } from "../dispatch/requests";
import { areasOf } from "../dispatch/areas";
import { adminStaffing } from "../dispatch/staffing";
import { ScanError, isScanType } from "../services/shipments";
import { answer, bodyOf, requireAdmin, userId } from "./http";

// Hubs finding someone to carry parcels, drivers answering, admins watching.
// Mounted inside trackingRoutes, which already requires a signed-in user.
const routes = new Hono();

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const NOT_FOUND = "Không tìm thấy lượt giao việc";
const NO_REQUEST = "Không tìm thấy yêu cầu";
const GONE = "Đơn này đã chuyển cho người khác";

/** The `:id` of the path; a value that is no uuid never reaches the database. */
const idOf = (c: Context, status: number, message: string): string => {
  const id = c.req.param("id")!;
  if (!UUID.test(id)) throw new ScanError(status, message);
  return id;
};

/** Most parcels one bulk call may touch: more would outlast the gateway's 10 s. */
const MAX_BULK = 200;

const idList = (v: unknown, max = Infinity): string[] => {
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x.length > 0 && x.length <= 128 && !x.includes("\0"))) {
    throw new ScanError(400, "Danh sách kiện không hợp lệ");
  }
  if (v.length > max) throw new ScanError(400, `Mỗi lần tối đa ${max} kiện`);
  return v;
};

/** `{company?, ref?}`; their length is checked where they are stored. */
const transportOf = (v: unknown): { company?: string; ref?: string } | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ScanError(400, "Hãng và số hiệu không hợp lệ");
  const { company, ref } = v as Record<string, unknown>;
  return { company: textOrNothing(company), ref: textOrNothing(ref) };
};

/** Undefined stays undefined; any other non-string is a 400. */
const textOrNothing = (v: unknown): string | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || v.includes("\0")) throw new ScanError(400, "Dữ liệu gửi lên không hợp lệ");
  return v;
};

// Hub staff
routes.get("/hub/agent-notes", answer((c) => hubNotes(userId(c))));
routes.get("/hub/drivers", answer((c) => hubDrivers(userId(c))));
routes.get("/hub/drivers/:userId/log", answer((c) => hubDriverLog(userId(c), c.req.param("userId")!)));
routes.post("/hub/drivers/:userId/ask", answer(async (c) => askDriver(userId(c), c.req.param("userId")!, await bodyOf(c)), 201));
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
    const orderIds = body.orderIds === undefined ? undefined : idList(body.orderIds, MAX_BULK);
    return handOver(userId(c), idOf(c, 404, NOT_FOUND), orderIds);
  }),
);
routes.post(
  "/hub/scans",
  answer(async (c) => {
    const body = await bodyOf(c);
    if (!isScanType(body.type)) throw new ScanError(400, "Dữ liệu quét không hợp lệ");
    return scanMany(userId(c), body.type, idList(body.orderIds, MAX_BULK), transportOf(body.transport));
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
routes.get("/shipper/agent-asks", answer((c) => driverAsks(userId(c))));
routes.get("/shipper/offer", answer((c) => currentOffer(userId(c))));
routes.post("/shipper/offers/:id/accept", answer((c) => acceptOffer(idOf(c, 409, GONE), userId(c))));
/** Pages from before the reasons send no body. */
const reasonBody = async (c: Context) => ((await c.req.text()) ? bodyOf(c) : {});
routes.post("/shipper/offers/:id/decline", answer(async (c) => declineOffer(idOf(c, 409, GONE), userId(c), whyOf(await reasonBody(c)))));
routes.post("/shipper/orders/:orderId/picked-up", answer((c) => markPickedUp(c.req.param("orderId")!, userId(c))));
routes.post("/shipper/orders/:orderId/arrived", answer((c) => markArrived(c.req.param("orderId")!, userId(c))));
routes.post(
  "/shipper/parcels",
  answer(async (c) => {
    const { action, orderIds } = await bodyOf(c);
    if (action !== "picked_up" && action !== "arrived") throw new ScanError(400, "Thao tác không hợp lệ");
    return reportParcels(userId(c), action, idList(orderIds, MAX_BULK));
  }),
);
routes.get("/shipper/log", answer((c) => driverLog(userId(c))));
routes.get("/shipper/areas", answer((c) => areasOf(userId(c))));
routes.get("/shipper/requests", answer((c) => listRequests({ driverId: userId(c) })));
routes.post(
  "/shipper/requests",
  answer(async (c) => {
    const { type, value, reason } = await bodyOf(c);
    return createRequest(userId(c), { type, value, reason });
  }, 201),
);
routes.post("/shipper/requests/:id/withdraw", answer((c) => withdrawRequest(userId(c), idOf(c, 404, NO_REQUEST))));

// Admins
routes.get("/admin/drivers", requireAdmin, answer(() => adminDrivers()));
routes.get("/admin/legs", requireAdmin, answer(() => adminLegs()));
routes.get("/admin/staffing", requireAdmin, answer(() => adminStaffing()));
routes.get("/admin/log", requireAdmin, answer(() => adminLog()));
routes.get(
  "/admin/requests",
  requireAdmin,
  answer(async (c) => {
    const status = c.req.query("status");
    if (status !== undefined && !isRequestStatus(status)) throw new ScanError(400, "Trạng thái không hợp lệ");
    return listRequests({ status });
  }),
);
routes.post("/admin/requests/:id/approve", requireAdmin, answer((c) => decideRequest(userId(c), idOf(c, 404, NO_REQUEST), true)));
routes.post(
  "/admin/requests/:id/reject",
  requireAdmin,
  answer(async (c) => {
    const { note } = await bodyOf(c);
    return decideRequest(userId(c), idOf(c, 404, NO_REQUEST), false, textOrNothing(note));
  }),
);

export default routes;
