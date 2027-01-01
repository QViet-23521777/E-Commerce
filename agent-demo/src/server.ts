// GỌI MÁY CHỦ GIAO HÀNG, đường riêng cho trợ lý.

const url = () => process.env.TRACKING_AGENT_URL;
export type Answer<T> = { ok: boolean; status: number; data?: T; message?: string };

export async function callServer<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<Answer<T>> {
  const res = await fetch(`${url()}/internal/agent${path}`, {
    method,
    headers: { "content-type": "application/json", "x-agent-secret": process.env.AGENT_SECRET ?? "" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  });
  const json = (await res.json().catch(() => ({}))) as { data?: T; message?: string };
  return { ok: res.ok, status: res.status, data: json.data, message: json.message };
}
