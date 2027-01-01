import { Hono } from "hono";
import { internalAuth } from "../middleware/internalAuth";
import {
  ScanError,
  assignHubStaff,
  cancelShipmentForOrder,
  getTrackingForUser,
  isScanType,
  listHubShipments,
  listHubs,
  removeHubStaff,
  scan,
} from "../services/shipments";
import { assignShipper, completeDelivery, listShipperJobs, listStaff, removeShipper, routeForShipper } from "../services/shippers";
import { accountRole } from "../lookup/role";
import { acceptLocation, inRange } from "../gps/location";
import { goNext, startTrip, stopTrip, wayFor } from "../services/trip";
import { bookRedelivery } from "../services/redelivery";
import { startSimulation } from "../sim/runner";
import { MAX_CAPACITY } from "../dispatch/config";
import { driverCard, driverParcels } from "../dispatch/views";
import chatRoutes from "./chat.routes";
import dispatchRoutes from "./dispatch.routes";
import { fail, handleError, requireAdmin, requireUser, userId, answer, bodyOf } from "./http";
import { addNote, agentAuth, agentRetry, type NoteInput } from "../dispatch/agent";
import { agentGroup, agentQueue, agentSend } from "../dispatch/auto";
import { agentNext, nextJobs, saveReading } from "../dispatch/next";
import { agentPlans, agentSplit, splitPlan } from "../dispatch/planning";
import { lateToTell, remindDrivers, tellLate } from "../dispatch/late";
import { agentForecast, askForHelp, tellForecast } from "../dispatch/staffing";

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Only an account made for the job may get it; throws before anything is written. */
const requireAccountRole = async (id: string, expected: "hub_staff" | "shipper") => {
  const role = await accountRole(id);
  if (role === null) throw new ScanError(404, "Không tìm thấy tài khoản");
  if (role !== expected) throw new ScanError(409, "Tài khoản không đúng vai trò để gán");
};

const trackingRoutes = new Hono();
trackingRoutes.use("*", requireUser);
trackingRoutes.route("/", dispatchRoutes);
trackingRoutes.route("/", chatRoutes);

trackingRoutes.get("/orders/:orderId", async (c) => {
  try {
    const view = await getTrackingForUser(c.req.param("orderId")!, userId(c));
    if (!view) return fail(c, 404, "Không tìm thấy thông tin vận chuyển");
    return c.json({ success: true, data: view });
  } catch (e) {
    return handleError(c, e);
  }
});

// The road from the driver to the buyer, while the driver is heading for this order.
trackingRoutes.get("/orders/:orderId/way", answer((c) => wayFor(c.req.param("orderId")!, userId(c))));

// The buyer chooses when to receive a parcel that could not be handed over.
trackingRoutes.put(
  "/orders/:orderId/redelivery",
  answer(async (c) => bookRedelivery(c.req.param("orderId")!, userId(c), (await bodyOf(c)).from)),
);

trackingRoutes.get("/hub/me", async (c) => {
  try {
    const data = await listHubShipments(userId(c));
    if (!data) return fail(c, 403, "Bạn không phải nhân viên của kho nào");
    return c.json({ success: true, data });
  } catch (e) {
    return handleError(c, e);
  }
});

trackingRoutes.post("/hub/scan", async (c) => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body.orderId !== "string" || !isScanType(body.type)) {
      return fail(c, 400, "Dữ liệu quét không hợp lệ");
    }
    const note = typeof body.note === "string" ? body.note : undefined;
    const shipperId: unknown = body.shipperId;
    if (
      shipperId !== undefined &&
      (typeof shipperId !== "string" || shipperId.length === 0 || shipperId.length > 128 || shipperId.includes("\0"))
    ) {
      return fail(c, 400, "Mã shipper không hợp lệ");
    }
    const transport: unknown = body.transport;
    if (transport !== undefined && (typeof transport !== "object" || transport === null || Array.isArray(transport))) {
      return fail(c, 400, "Hãng và số hiệu không hợp lệ");
    }
    const data = await scan({
      orderId: body.orderId,
      type: body.type,
      actorId: userId(c),
      note,
      shipperId,
      transport: transport as { company?: string; ref?: string } | undefined,
    });
    return c.json({ success: true, data });
  } catch (e) {
    return handleError(c, e);
  }
});

trackingRoutes.get("/shipper/me", async (c) => {
  try {
    const data = await listShipperJobs(userId(c));
    if (!data) return fail(c, 403, "Bạn không phải shipper của kho nào");
    const [profile, parcels] = await Promise.all([driverCard(userId(c)), driverParcels(userId(c))]);
    return c.json({ success: true, data: { ...data, profile, parcels } });
  } catch (e) {
    return handleError(c, e);
  }
});

// POST so the shipper's position stays out of URLs and access logs.
trackingRoutes.post(
  "/shipper/route",
  answer(async (c) => {
    const { lat, lng, orderId } = await bodyOf(c);
    if (!inRange(lat, 90) || !inRange(lng, 180)) throw new ScanError(400, "Toạ độ không hợp lệ");
    if (orderId !== undefined && (typeof orderId !== "string" || !UUID_RE.test(orderId))) {
      throw new ScanError(400, "Dữ liệu gửi lên không hợp lệ");
    }
    return routeForShipper(userId(c), { lat, lng }, orderId);
  }),
);

trackingRoutes.post(
  "/shipper/trip",
  answer(async (c) => {
    const { action, orderId, lat, lng } = await bodyOf(c);
    if (action === "start") return startTrip(userId(c), inRange(lat, 90) && inRange(lng, 180) ? { lat, lng } : undefined);
    if (action === "stop") return stopTrip(userId(c));
    if (action !== "next") throw new ScanError(400, "Thao tác không hợp lệ");
    if (typeof orderId !== "string" || !UUID_RE.test(orderId)) throw new ScanError(400, "Dữ liệu gửi lên không hợp lệ");
    return goNext(userId(c), orderId);
  }),
);

trackingRoutes.post("/shipper/orders/:orderId/location", async (c) => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return fail(c, 400, "Toạ độ không hợp lệ");
    const result = await acceptLocation(c.req.param("orderId")!, userId(c), {
      lat: body.lat,
      lng: body.lng,
      accuracy: body.accuracy,
    });
    return c.json({ success: true, data: { accepted: result === "accepted" } });
  } catch (e) {
    return handleError(c, e);
  }
});

trackingRoutes.post("/shipper/orders/:orderId/complete", async (c) => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || (body.result !== "delivered" && body.result !== "failed")) {
      return fail(c, 400, "Kết quả giao hàng không hợp lệ");
    }
    const note = typeof body.note === "string" ? body.note : undefined;
    const data = await completeDelivery(c.req.param("orderId")!, userId(c), body.result, note);
    return c.json({ success: true, data });
  } catch (e) {
    return handleError(c, e);
  }
});

trackingRoutes.get("/admin/hubs", requireAdmin, async (c) => {
  try {
    return c.json({ success: true, data: await listHubs() });
  } catch (e) {
    return handleError(c, e);
  }
});

trackingRoutes.get("/admin/staff", requireAdmin, async (c) => {
  try {
    return c.json({ success: true, data: await listStaff() });
  } catch (e) {
    return handleError(c, e);
  }
});

trackingRoutes.put("/admin/hub-staff/:userId", requireAdmin, async (c) => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body.hubCode !== "string") return fail(c, 400, "Thiếu mã kho");
    await requireAccountRole(c.req.param("userId")!, "hub_staff");
    await assignHubStaff(c.req.param("userId")!, body.hubCode);
    return c.json({ success: true, data: { userId: c.req.param("userId")!, hubCode: body.hubCode } });
  } catch (e) {
    return handleError(c, e);
  }
});

trackingRoutes.delete("/admin/hub-staff/:userId", requireAdmin, async (c) => {
  try {
    await removeHubStaff(c.req.param("userId")!);
    return c.json({ success: true, data: null });
  } catch (e) {
    return handleError(c, e);
  }
});

trackingRoutes.put("/admin/shippers/:userId", requireAdmin, async (c) => {
  try {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body.hubCode !== "string") return fail(c, 400, "Thiếu mã kho");
    const { kind, capacity } = body;
    if (kind !== undefined && kind !== "shipper" && kind !== "truck") return fail(c, 400, "Loại người chở không hợp lệ");
    if (capacity !== undefined && !(Number.isInteger(capacity) && capacity >= 1 && capacity <= MAX_CAPACITY)) {
      return fail(c, 400, `Sức chở cần từ 1 đến ${MAX_CAPACITY} kiện`);
    }
    await requireAccountRole(c.req.param("userId")!, "shipper");
    await assignShipper(c.req.param("userId")!, body.hubCode, { kind, capacity });
    return c.json({ success: true, data: { userId: c.req.param("userId")!, hubCode: body.hubCode } });
  } catch (e) {
    return handleError(c, e);
  }
});

trackingRoutes.delete("/admin/shippers/:userId", requireAdmin, async (c) => {
  try {
    await removeShipper(c.req.param("userId")!);
    return c.json({ success: true, data: null });
  } catch (e) {
    return handleError(c, e);
  }
});

trackingRoutes.post("/admin/shipments/:orderId/simulate", requireAdmin, async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const speed = body && body.speed !== undefined ? body.speed : 600;
    await startSimulation(c.req.param("orderId")!, speed);
    return c.json({ success: true, data: { started: true, speed } }, 202);
  } catch (e) {
    return handleError(c, e);
  }
});

// Service-to-service only; the gateway does not route /internal.
export const internalRoutes = new Hono();
internalRoutes.post("/shipments/:orderId/cancel", internalAuth, async (c) => {
  try {
    const result = await cancelShipmentForOrder(c.req.param("orderId")!);
    if (result === "too_late") {
      return fail(c, 409, "Đơn đã được giao cho đơn vị vận chuyển, không thể huỷ");
    }
    return c.json({ success: true, data: { status: "cancelled" } });
  } catch (e) {
    return handleError(c, e);
  }
});

// The dispatch assistant, with a secret of its own; also not routed by the gateway.
internalRoutes.post(
  "/agent/dispatches/:id/retry",
  agentAuth,
  answer(async (c) => {
    const id = c.req.param("id")!;
    if (!UUID_RE.test(id)) throw new ScanError(404, "Không tìm thấy lượt giao việc");
    const body: unknown = await c.req.json().catch(() => ({}));
    return agentRetry(id, (body as { detail?: unknown } | null)?.detail);
  }),
);
internalRoutes.get("/agent/queue", agentAuth, answer(() => agentQueue()));
internalRoutes.get("/agent/plans", agentAuth, answer(() => agentPlans()));
internalRoutes.get("/agent/dispatches/:id/split", agentAuth, answer((c) => splitPlan(c.req.param("id")!)));
internalRoutes.post("/agent/dispatches/:id/split", agentAuth, answer(async (c) => agentSplit(c.req.param("id")!, await bodyOf(c)), 201));
internalRoutes.get("/agent/next", agentAuth, answer(() => nextJobs()));
internalRoutes.post("/agent/dispatches/:id/next", agentAuth, answer(async (c) => agentNext(c.req.param("id")!, await bodyOf(c)), 201));
internalRoutes.post("/agent/offers/:id/reading", agentAuth, answer(async (c) => saveReading(c.req.param("id")!, await bodyOf(c)), 201));
internalRoutes.get("/agent/late", agentAuth, answer(() => lateToTell()));
internalRoutes.post("/agent/late", agentAuth, answer(async (c) => tellLate(await bodyOf(c)), 201));
internalRoutes.post("/agent/late/drivers", agentAuth, answer(async (c) => remindDrivers(await bodyOf(c)), 201));
internalRoutes.get("/agent/forecast", agentAuth, answer(() => agentForecast()));
internalRoutes.post("/agent/forecast", agentAuth, answer(async (c) => tellForecast(await bodyOf(c)), 201));
internalRoutes.post("/agent/forecast/ask", agentAuth, answer(async (c) => askForHelp(await bodyOf(c)), 201));
internalRoutes.post("/agent/dispatches", agentAuth, answer(async (c) => agentSend(await bodyOf(c)), 201));
internalRoutes.post("/agent/dispatches/group", agentAuth, answer(async (c) => agentGroup(await bodyOf(c))));
internalRoutes.post(
  "/agent/notes",
  agentAuth,
  answer(async (c) => addNote((await bodyOf(c)) as unknown as NoteInput), 201),
);

export default trackingRoutes;
