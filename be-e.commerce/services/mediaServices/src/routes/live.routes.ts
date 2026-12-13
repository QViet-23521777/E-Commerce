import { Context, Hono, Next } from "hono";
import { createSession, endByOwner, getSession, issueViewerToken, listLive, mySessions, startSession } from "../live/service";
import type { Result } from "../calls/service";

const fail = (c: Context, status: number, message: string) => c.json({ success: false, message }, status as 400);

const requireSeller = async (c: Context, next: Next) => {
  if (!c.req.header("x-user-id")) return fail(c, 401, "Bạn cần đăng nhập");
  if (c.req.header("x-user-role") !== "seller") return fail(c, 403, "Chỉ người bán mới có quyền này");
  await next();
};

const userId = (c: Context) => c.req.header("x-user-id")!;
const bodyOf = async (c: Context): Promise<Record<string, unknown>> => {
  const b = await c.req.json().catch(() => null);
  return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
};

/** Result errors keep their status; anything thrown (DB down, ...) becomes 503. */
const handle =
  (fn: (c: Context) => Promise<Response>) =>
  async (c: Context): Promise<Response> => {
    try {
      return await fn(c);
    } catch (e) {
      console.error("[media] live unexpected error:", e instanceof Error ? e.message : e);
      return fail(c, 503, "Dịch vụ tạm thời không khả dụng");
    }
  };

const reply = <T>(c: Context, r: Result<T>, okStatus = 200) =>
  r.ok ? c.json({ success: true, data: r.value }, okStatus as 200) : fail(c, r.status, r.message);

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

// Public routes
liveRoutes.get(
  "/live",
  handle(async (c) => c.json({ success: true, data: await listLive() })),
);
liveRoutes.get("/live/:id", handle(async (c) => reply(c, await getSession(c.req.param("id")!))));
liveRoutes.post("/live/:id/viewer-token", handle(async (c) => reply(c, await issueViewerToken(c.req.param("id")!))));

export default liveRoutes;
