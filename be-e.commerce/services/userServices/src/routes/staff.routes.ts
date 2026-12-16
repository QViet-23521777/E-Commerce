import { Context, Hono, Next } from "hono";
import { changePassword, login, logout, refreshToken } from "../controllers/staff.controller";
import { extractUser } from "../middleware/extractUser";
import { internalAuth } from "../middleware/internalAuth";
import { validateLogin } from "../middleware/validateRequest";
import type { StaffRole } from "../services/role.services";

const PORTAL_ROLE = new Map<string, StaffRole>([
  ["hub", "hub_staff"],
  ["shipper", "shipper"],
]);

const resolvePortal = async (c: Context, next: Next) => {
  const role = PORTAL_ROLE.get(c.req.param("portal") ?? "");
  if (!role) return c.json({ success: false, message: "Not found" }, 404);
  c.set("staffRole", role);
  await next();
};

const staffRoutes = new Hono();

staffRoutes.use("/*", internalAuth);
staffRoutes.use("/:portal/*", resolvePortal);

staffRoutes.post("/:portal/login", validateLogin, login);
staffRoutes.post("/:portal/refresh-token", refreshToken);
// The gateway has already checked that the token belongs to this portal.
staffRoutes.post("/:portal/logout", extractUser, logout);
staffRoutes.post("/:portal/change-password", extractUser, changePassword);

export default staffRoutes;
