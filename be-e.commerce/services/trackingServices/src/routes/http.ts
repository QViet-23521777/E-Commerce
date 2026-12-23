import type { Context, Next } from "hono";
import { ScanError } from "../services/shipments";

// Shared by every public route file of this service.

export const fail = (c: Context, status: number, message: string) =>
  c.json({ success: false, message }, status as 400);

export const handleError = (c: Context, e: unknown) => {
  if (e instanceof ScanError) return fail(c, e.status, e.message);
  console.error("[tracking] unexpected error:", e instanceof Error ? e.message : e);
  return fail(c, 500, "Lỗi hệ thống");
};

/** Answers `{success, data}`; a ScanError keeps its status, anything else is a 500. */
export const answer =
  (fn: (c: Context) => Promise<unknown>, status = 200) =>
  async (c: Context): Promise<Response> => {
    try {
      return c.json({ success: true, data: (await fn(c)) ?? null }, status as 200);
    } catch (e) {
      return handleError(c, e);
    }
  };

/** The JSON body as an object; anything else is a 400. */
export const bodyOf = async (c: Context): Promise<Record<string, unknown>> => {
  const body: unknown = await c.req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ScanError(400, "Dữ liệu gửi lên không hợp lệ");
  return body as Record<string, unknown>;
};

export const userId = (c: Context) => c.req.header("x-user-id")!;

export const requireUser = async (c: Context, next: Next) => {
  if (!c.req.header("x-user-id")) return fail(c, 401, "Bạn cần đăng nhập");
  await next();
};

export const requireAdmin = async (c: Context, next: Next) => {
  const role = c.req.header("x-user-role");
  if (role !== "admin" && role !== "superadmin") return fail(c, 403, "Bạn không có quyền thực hiện");
  await next();
};
