import { Hono } from "hono";
import { authenticate } from "../middleware/authMiddleware";
import { Request } from "../utils/proxy";

// Exactly the browser-facing media routes, each declared explicitly.
// There is deliberately no catch-all, so media-service internals are never reachable.
const router = new Hono();

const base = () => `${process.env.MEDIA_SERVICE_URL}/api/media`;

// Path params are decoded by Hono; re-encode so a value like "..%2Finternal"
// cannot change the upstream path.
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const param = (c: { req: { param: (k: string) => string } }, k: string) =>
  encodeURIComponent(c.req.param(k));
const validId = (k: string) => async (c: any, next: any) =>
  SAFE_ID.test(c.req.param(k))
    ? next()
    : c.json({ success: false, message: "Not found" }, 404);

router.post("/calls", authenticate, (c) => Request(c, `${base()}/calls`, "POST"));

router.get("/calls/active", authenticate, (c) =>
  Request(c, `${base()}/calls/active`, "GET"),
);

for (const action of ["accept", "reject", "cancel", "end", "heartbeat"]) {
  router.post(`/calls/:id/${action}`, authenticate, validId("id"), (c) =>
    Request(c, `${base()}/calls/${param(c, "id")}/${action}`, "POST"),
  );
}

router.get("/ice-servers", authenticate, (c) =>
  Request(c, `${base()}/ice-servers`, "GET"),
);

// Livestream. Registration order matters: /live/mine must precede /live/:id.
router.get("/live", (c) => Request(c, `${base()}/live`, "GET"));
router.post("/live", authenticate, (c) => Request(c, `${base()}/live`, "POST"));
router.get("/live/mine", authenticate, (c) => Request(c, `${base()}/live/mine`, "GET"));
router.get("/live/:id", validId("id"), (c) =>
  Request(c, `${base()}/live/${param(c, "id")}`, "GET"),
);
router.get("/live/:id/messages", validId("id"), (c) =>
  Request(c, `${base()}/live/${param(c, "id")}/messages`, "GET"),
);
router.post("/live/:id/viewer-token", validId("id"), (c) =>
  Request(c, `${base()}/live/${param(c, "id")}/viewer-token`, "POST"),
);
for (const action of ["start", "end", "pin", "voucher"]) {
  router.post(`/live/:id/${action}`, authenticate, validId("id"), (c) =>
    Request(c, `${base()}/live/${param(c, "id")}/${action}`, "POST"),
  );
}
router.delete("/live/:id/pin", authenticate, validId("id"), (c) =>
  Request(c, `${base()}/live/${param(c, "id")}/pin`, "DELETE"),
);

// LiveKit webhook: media verifies the signature over the raw body + Authorization
// header, so forward both untouched. Request() would drop Authorization and add
// x-internal-secret, hence this dedicated handler.
router.post("/livekit/webhook", async (c) => {
  try {
    const headers: Record<string, string> = {};
    const contentType = c.req.header("content-type");
    const authorization = c.req.header("authorization");
    if (contentType) headers["content-type"] = contentType;
    if (authorization) headers["authorization"] = authorization;
    const res = await fetch(`${base()}/livekit/webhook`, {
      method: "POST",
      headers,
      body: await c.req.text(),
      signal: AbortSignal.timeout(10_000),
    });
    return c.body(await res.text(), res.status as any, {
      "Content-Type": res.headers.get("content-type") || "application/json",
    });
  } catch (error: any) {
    if (error?.name === "BodyLimitError") throw error;
    console.error("[proxy] livekit webhook failed:", error?.name ?? "Error", error?.message ?? error);
    return c.json({ success: false, message: "Upstream unavailable" }, 502);
  }
});

export default router;
