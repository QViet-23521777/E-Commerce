import { Context, Hono, Next } from "hono";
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
import { assignShipper, completeDelivery, listShipperJobs, listStaff, removeShipper } from "../services/shippers";
import { accountRole } from "../lookup/role";
import { acceptLocation } from "../gps/location";
import { startSimulation } from "../sim/runner";

const fail = (c: Context, status: number, message: string) =>
  c.json({ success: false, message }, status as 400);

const handleError = (c: Context, e: unknown) => {
  if (e instanceof ScanError) return fail(c, e.status, e.message);
  console.error("[tracking] unexpected error:", e instanceof Error ? e.message : e);
  return fail(c, 500, "Lỗi hệ thống");
};

const requireUser = async (c: Context, next: Next) => {
  if (!c.req.header("x-user-id")) return fail(c, 401, "Bạn cần đăng nhập");
  await next();
};

const requireAdmin = async (c: Context, next: Next) => {
  const role = c.req.header("x-user-role");
  if (role !== "admin" && role !== "superadmin") return fail(c, 403, "Bạn không có quyền thực hiện");
  await next();
};

const userId = (c: Context) => c.req.header("x-user-id")!;

/** Only an account made for the job may get it; throws before anything is written. */
const requireAccountRole = async (id: string, expected: "hub_staff" | "shipper") => {
  const role = await accountRole(id);
  if (role === null) throw new ScanError(404, "Không tìm thấy tài khoản");
  if (role !== expected) throw new ScanError(409, "Tài khoản không đúng vai trò để gán");
};

const trackingRoutes = new Hono();
trackingRoutes.use("*", requireUser);

trackingRoutes.get("/orders/:orderId", async (c) => {
  try {
    const view = await getTrackingForUser(c.req.param("orderId")!, userId(c));
    if (!view) return fail(c, 404, "Không tìm thấy thông tin vận chuyển");
    return c.json({ success: true, data: view });
  } catch (e) {
    return handleError(c, e);
  }
});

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
    const data = await scan({ orderId: body.orderId, type: body.type, actorId: userId(c), note, shipperId });
    return c.json({ success: true, data });
  } catch (e) {
    return handleError(c, e);
  }
});

trackingRoutes.get("/shipper/me", async (c) => {
  try {
    const data = await listShipperJobs(userId(c));
    if (!data) return fail(c, 403, "Bạn không phải shipper của kho nào");
    return c.json({ success: true, data });
  } catch (e) {
    return handleError(c, e);
  }
});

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
    await requireAccountRole(c.req.param("userId")!, "shipper");
    await assignShipper(c.req.param("userId")!, body.hubCode);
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

export default trackingRoutes;
