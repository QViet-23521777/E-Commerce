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

export default router;
