import { Context, Hono, Next } from "hono";
import {
  createSession,
  createVoucher,
  endByOwner,
  getSession,
  issueViewerToken,
  listLive,
  mySessions,
  pinProduct,
  recentMessages,
  reportViewers,
  sessionStatus,
  startSession,
  storeMessages,
  unpinProduct,
} from "../live/service";
import { handleLivekitWebhook } from "../live/webhook";
import { internalAuth } from "../middleware/internalAuth";
import { bodyOf, fail, handle, reply, userId } from "./http";

const requireSeller = async (c: Context, next: Next) => {
  if (!c.req.header("x-user-id")) return fail(c, 401, "Bạn cần đăng nhập");
  if (c.req.header("x-user-role") !== "seller") return fail(c, 403, "Chỉ người bán mới có quyền này");
  await next();
};

const liveRoutes = new Hono();

// Seller routes
liveRoutes.post(
  "/live",
  requireSeller,
  handle(async (c) => {
    const b = await bodyOf(c);
    return reply(c, await createSession(userId(c), { title: b.title, sellerName: b.sellerName }), 201);
  }),
);
liveRoutes.get(
  "/live/mine",
  requireSeller,
  handle(async (c) => c.json({ success: true, data: await mySessions(userId(c)) })),
);
liveRoutes.post("/live/:id/start", requireSeller, handle(async (c) => reply(c, await startSession(userId(c), c.req.param("id")!))));
liveRoutes.post("/live/:id/end", requireSeller, handle(async (c) => reply(c, await endByOwner(userId(c), c.req.param("id")!))));
liveRoutes.post(
  "/live/:id/pin",
  requireSeller,
  handle(async (c) => reply(c, await pinProduct(userId(c), c.req.param("id")!, (await bodyOf(c)).productId))),
);
liveRoutes.post(
  "/live/:id/voucher",
  requireSeller,
  handle(async (c) => reply(c, await createVoucher(userId(c), c.req.param("id")!, await bodyOf(c)))),
);
liveRoutes.delete("/live/:id/pin", requireSeller, handle(async (c) => reply(c, await unpinProduct(userId(c), c.req.param("id")!))));

// LiveKit calls this (signed); the raw body and Authorization header must reach verifyWebhook untouched.
liveRoutes.post(
  "/livekit/webhook",
  handle(async (c) => {
    const status = await handleLivekitWebhook(await c.req.text(), c.req.header("authorization"));
    return status === 401 ? fail(c, 401, "Invalid signature") : c.json({ success: true });
  }),
);

// Public routes
liveRoutes.get(
  "/live",
  handle(async (c) => c.json({ success: true, data: await listLive() })),
);
liveRoutes.get("/live/:id", handle(async (c) => reply(c, await getSession(c.req.param("id")!))));
liveRoutes.get("/live/:id/messages", handle(async (c) => reply(c, await recentMessages(c.req.param("id")!))));
liveRoutes.post("/live/:id/viewer-token", handle(async (c) => reply(c, await issueViewerToken(c.req.param("id")!))));

// Internal routes (realtime -> media), mounted at /internal/live. Not reachable through the gateway.
export const liveInternalRoutes = new Hono();
liveInternalRoutes.use("*", internalAuth);
liveInternalRoutes.post(
  "/:id/messages",
  handle(async (c) => reply(c, await storeMessages(c.req.param("id")!, (await bodyOf(c)).messages))),
);
liveInternalRoutes.post(
  "/:id/viewers",
  handle(async (c) => reply(c, await reportViewers(c.req.param("id")!, (await bodyOf(c)).count))),
);
liveInternalRoutes.get("/:id/status", handle(async (c) => reply(c, await sessionStatus(c.req.param("id")!))));

export default liveRoutes;
