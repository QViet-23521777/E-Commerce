import { Hono } from "hono";
import { internalAuth } from "../middleware/internalAuth";
import { getRoleName } from "../services/role.services";
import { findUserById } from "../services/userServices";

const internalRoutes = new Hono();

internalRoutes.use("/*", internalAuth);

/** The account's role; tracking-service asks before giving someone a hub. */
internalRoutes.get("/users/:id/role", async (c) => {
  try {
    const user = await findUserById(c.req.param("id"));
    if (!user) return c.json({ success: false, message: "USER_NOT_FOUND" }, 404);
    return c.json({ success: true, data: { role: await getRoleName(user.roleId) } });
  } catch {
    return c.json({ success: false, message: "Internal error" }, 500);
  }
});

export default internalRoutes;
