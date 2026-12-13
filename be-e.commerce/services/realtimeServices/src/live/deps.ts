import Redis from "ioredis";

export type LiveStatus = "scheduled" | "live" | "ended";
export type LiveChatMessage = { id: string; sessionId: string; userId: string; userName: string; text: string; at: string };

/** Everything the live socket layer needs from the outside world; injected so tests run without media or Redis. */
export type LiveDeps = {
  status(id: string): Promise<{ status: LiveStatus; sellerId: string } | null>;
  history(id: string): Promise<LiveChatMessage[]>;
  reportViewers(id: string, count: number): Promise<void>;
  viewerCache: { set(id: string, count: number): Promise<void> };
  /** Drops any cached status for the session (called when it ends). */
  forget?(id: string): void;
};

export const VIEWER_TTL_S = 30;
const STATUS_TTL_MS = 5_000;
const HTTP_TIMEOUT_MS = 4_000;

export type LiveHttpConfig = { mediaServiceUrl: string; internalSecret: string };

/** Redis-backed viewer count: `live:viewers:{id}` with a 30 s TTL. */
export function redisViewerCache(redis: Redis): LiveDeps["viewerCache"] {
  return {
    async set(id, count) {
      await redis.set(`live:viewers:${id}`, String(count), "EX", VIEWER_TTL_S);
    },
  };
}

/** In-memory stand-in for tests (and a place to read back what was set). */
export function memoryViewerCache(): LiveDeps["viewerCache"] & { values: Map<string, number> } {
  const values = new Map<string, number>();
  return {
    values,
    async set(id, count) {
      values.set(id, count);
    },
  };
}

/** Talks to media-service over HTTP; status is cached for 5 s. */
export function httpLiveDeps(cfg: LiveHttpConfig, viewerCache: LiveDeps["viewerCache"]): LiveDeps {
  const base = cfg.mediaServiceUrl.replace(/\/+$/, "");
  const headers = { "x-internal-secret": cfg.internalSecret, "content-type": "application/json" };
  const cache = new Map<string, { at: number; value: { status: LiveStatus; sellerId: string } | null }>();

  const call = (path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, { ...init, headers, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });

  return {
    viewerCache,
    forget: (id) => void cache.delete(id),
    async status(id) {
      const hit = cache.get(id);
      if (hit && Date.now() - hit.at < STATUS_TTL_MS) return hit.value;
      const res = await call(`/internal/live/${encodeURIComponent(id)}/status`);
      if (res.status === 404) {
        cache.set(id, { at: Date.now(), value: null });
        return null;
      }
      if (!res.ok) throw new Error(`media status ${res.status}`);
      const body = (await res.json()) as { data?: { status: LiveStatus; sellerId: string } };
      const value = body.data ? { status: body.data.status, sellerId: body.data.sellerId } : null;
      cache.set(id, { at: Date.now(), value });
      return value;
    },
    async history(id) {
      const res = await fetch(`${base}/api/media/live/${encodeURIComponent(id)}/messages`, {
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`media history ${res.status}`);
      const body = (await res.json()) as { data?: LiveChatMessage[] };
      return Array.isArray(body.data) ? body.data : [];
    },
    async reportViewers(id, count) {
      const res = await call(`/internal/live/${encodeURIComponent(id)}/viewers`, {
        method: "POST",
        body: JSON.stringify({ count }),
      });
      if (!res.ok) throw new Error(`media viewers ${res.status}`);
    },
  };
}

/** Fakes for tests. */
export function memoryLiveDeps(
  sessions: Record<string, { status: LiveStatus; sellerId: string }> = {},
  messages: Record<string, LiveChatMessage[]> = {},
): LiveDeps & { sessions: typeof sessions; reports: Array<[string, number]>; cache: ReturnType<typeof memoryViewerCache> } {
  const cache = memoryViewerCache();
  const reports: Array<[string, number]> = [];
  return {
    sessions,
    reports,
    cache,
    viewerCache: cache,
    status: async (id) => sessions[id] ?? null,
    history: async (id) => messages[id] ?? [],
    reportViewers: async (id, count) => void reports.push([id, count]),
  };
}
