import { Hono } from "hono";
import { internalAuth } from "../middleware/internalAuth";
import { getConversationParties } from "../services/chat.services";

const internalRoutes = new Hono();

// Used by media-service to resolve who is in a conversation before ringing.
internalRoutes.get("/conversations/:id", internalAuth, async (c) => {
  try {
    const data = await getConversationParties(c.req.param("id") ?? "");
    if (!data) return c.json({ success: false, message: "Không tìm thấy hội thoại" }, 404);
    return c.json({ success: true, data });
  } catch (error) {
    console.error("internal conversation lookup error:", error);
    return c.json({ success: false, message: "Lỗi hệ thống" }, 500);
  }
});

export default internalRoutes;
