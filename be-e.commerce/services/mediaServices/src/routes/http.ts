import type { Context } from "hono";
import type { Result } from "../calls/service";

export const fail = (c: Context, status: number, message: string) => c.json({ success: false, message }, status as 400);

export const userId = (c: Context) => c.req.header("x-user-id")!;

export const bodyOf = async (c: Context): Promise<Record<string, unknown>> => {
  const b = await c.req.json().catch(() => null);
  return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
};

/** Runs a handler; Result errors keep their status, anything thrown (Redis down, DB down, ...) becomes 503. */
export const handle =
  (fn: (c: Context) => Promise<Response>) =>
  async (c: Context): Promise<Response> => {
    try {
      return await fn(c);
    } catch (e) {
      console.error("[media] unexpected error:", e instanceof Error ? e.message : e);
      return fail(c, 503, "Dịch vụ tạm thời không khả dụng");
    }
  };

export const reply = <T>(c: Context, r: Result<T>, okStatus = 200) =>
  r.ok ? c.json({ success: true, data: r.value }, okStatus as 200) : fail(c, r.status, r.message);
