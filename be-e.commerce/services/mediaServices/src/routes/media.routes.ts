import { Context, Hono, Next } from "hono";
import { acceptCall, activeCallFor, cancelCall, endCall, heartbeat, rejectCall, startCall, Result } from "../calls/service";
import { getIceServers } from "../ice/servers";

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

const fail = (c: Context, status: number, message: string) => c.json({ success: false, message }, status as 400);

const requireUser = async (c: Context, next: Next) => {
  if (!c.req.header("x-user-id")) return fail(c, 401, "Bạn cần đăng nhập");
  await next();
};

const validId = async (c: Context, next: Next) => {
  if (!SAFE_ID.test(c.req.param("id") ?? "")) return fail(c, 404, "Not found");
  await next();
};

const userId = (c: Context) => c.req.header("x-user-id")!;
const bodyOf = async (c: Context): Promise<Record<string, unknown>> => {
  const b = await c.req.json().catch(() => null);
  return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
};
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Runs a handler; Result errors keep their status, anything thrown (Redis down, ...) becomes 503. */
const handle =
  (fn: (c: Context) => Promise<Response>) =>
  async (c: Context): Promise<Response> => {
    try {
      return await fn(c);
    } catch (e) {
      console.error("[media] unexpected error:", e instanceof Error ? e.message : e);
      return fail(c, 503, "Dịch vụ tạm thời không khả dụng");
    }
  };

const reply = <T>(c: Context, r: Result<T>, okStatus = 200) =>
  r.ok ? c.json({ success: true, data: r.value }, okStatus as 200) : fail(c, r.status, r.message);

const mediaRoutes = new Hono();
// Only calls and ice-servers need a user; live routes (mounted alongside) have their own guards.
mediaRoutes.use("/calls/*", requireUser);
mediaRoutes.use("/ice-servers", requireUser);

mediaRoutes.post(
  "/calls",
  handle(async (c) => {
    const b = await bodyOf(c);
    const conversationId = str(b.conversationId);
    const socketId = str(b.socketId);
    if (!conversationId || !socketId) return fail(c, 400, "conversationId and socketId are required");
    return reply(c, await startCall(userId(c), conversationId, socketId), 201);
  }),
);

mediaRoutes.get(
  "/calls/active",
  handle(async (c) => c.json({ success: true, data: await activeCallFor(userId(c)) })),
);

mediaRoutes.post(
  "/calls/:id/accept",
  validId,
  handle(async (c) => {
    const socketId = str((await bodyOf(c)).socketId);
    if (!socketId) return fail(c, 400, "socketId is required");
    return reply(c, await acceptCall(userId(c), c.req.param("id")!, socketId));
  }),
);

mediaRoutes.post("/calls/:id/reject", validId, handle(async (c) => reply(c, await rejectCall(userId(c), c.req.param("id")!))));
mediaRoutes.post("/calls/:id/cancel", validId, handle(async (c) => reply(c, await cancelCall(userId(c), c.req.param("id")!))));
// No client-supplied reason: endCall's default ("hangup") is the only one a user can cause.
mediaRoutes.post("/calls/:id/end", validId, handle(async (c) => reply(c, await endCall(userId(c), c.req.param("id")!))));

mediaRoutes.post(
  "/calls/:id/heartbeat",
  validId,
  handle(async (c) => {
    const r = await heartbeat(userId(c), c.req.param("id")!);
    return r.ok ? c.body(null, 204) : fail(c, r.status, r.message);
  }),
);

mediaRoutes.get(
  "/ice-servers",
  handle(async (c) => c.json({ success: true, data: { iceServers: await getIceServers() } })),
);

export default mediaRoutes;
