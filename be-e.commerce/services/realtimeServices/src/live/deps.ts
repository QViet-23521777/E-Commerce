import Redis from "ioredis";
import { memoryChatRateLimiter, type ChatRateLimiter } from "./rateLimit";

export type LiveStatus = "scheduled" | "live" | "ended";
export type LiveChatMessage = { id: string; sessionId: string; userId: string; userName: string; text: string; at: string };

/** Everything the live socket layer needs from the outside world; injected so tests run without media or Redis. */
export type LiveDeps = {
  status(id: string): Promise<{ status: LiveStatus; sellerId: string } | null>;
  history(id: string): Promise<LiveChatMessage[]>;
  reportViewers(id: string, count: number): Promise<void>;
  /** Persists a batch of chat messages in media-service (throws on failure). */
  flushMessages(id: string, messages: LiveChatMessage[]): Promise<void>;
  chatRateLimit: ChatRateLimiter;
  viewerCache: { set(id: string, count: number): Promise<void> };
  /** Drops any cached status for the session (called when it starts or ends). Never lifts the ended tombstone. */
  forget?(id: string): void;
  /** Tombstones the session as ended (live.ended); kept until the process restarts. */
  markEnded?(id: string): void;
  isEnded?(id: string): boolean;
};

export const VIEWER_TTL_S = 30;
const STATUS_TTL_MS = 5_000;
export const STATUS_CACHE_MAX = 1000;
const UNKNOWN_TTL_MS = 30_000;
export const UNKNOWN_CACHE_MAX = 500;
const HTTP_TIMEOUT_MS = 4_000;

export type LiveHttpConfig = { mediaServiceUrl: string; internalSecret: string; statusCacheMax?: number };

/** Redis-backed viewer count: `live:viewers:{id}` with a 30 s TTL. */
export function redisViewerCache(redis: Redis): LiveDeps["viewerCache"] {
  return {
    async set(id, count) {
      await redis.set(`live:viewers:${id}`, String(count), "EX", VIEWER_TTL_S);
    },
  };
}

/** Ended sessions seen by this process. A status read never reports one of them as live. */
function endedTombstones() {
  const ended = new Set<string>();
  return {
    markEnded: (id: string) => void ended.add(id),
    isEnded: (id: string) => ended.has(id),
    /** Downgrades a live answer that raced the end (e.g. a fetch sent before live.ended arrived). */
    apply<T extends { status: LiveStatus } | null>(id: string, value: T): T {
      return value && value.status === "live" && ended.has(id) ? { ...value, status: "ended" } : value;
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

/**
 * Talks to media-service over HTTP. Live/ended statuses are cached for 5 s; a scheduled one is never cached.
 * Unknown (404) ids sit in a separate map (max 500, 30 s) so a flood of random ids costs one media call each
 * and never evicts a cached session.
 */
export function httpLiveDeps(
  cfg: LiveHttpConfig,
  viewerCache: LiveDeps["viewerCache"],
  chatRateLimit: ChatRateLimiter,
): LiveDeps & { cacheSize(): number; unknownSize(): number } {
  const base = cfg.mediaServiceUrl.replace(/\/+$/, "");
  const headers = { "x-internal-secret": cfg.internalSecret, "content-type": "application/json" };
  const cache = new Map<string, { at: number; value: { status: LiveStatus; sellerId: string } | null }>();
  const unknown = new Map<string, number>(); // id -> when media answered 404
  const tombstones = endedTombstones();

  const max = cfg.statusCacheMax ?? STATUS_CACHE_MAX;
  const remember = (id: string, value: { status: LiveStatus; sellerId: string } | null) => {
    const now = Date.now();
    cache.delete(id);
    for (const [k, v] of cache) if (now - v.at >= STATUS_TTL_MS) cache.delete(k);
    while (cache.size >= max) cache.delete(cache.keys().next().value as string); // oldest first
    cache.set(id, { at: now, value });
  };

  const rememberUnknown = (id: string) => {
    const now = Date.now();
    unknown.delete(id);
    for (const [k, at] of unknown) if (now - at >= UNKNOWN_TTL_MS) unknown.delete(k);
    while (unknown.size >= UNKNOWN_CACHE_MAX) unknown.delete(unknown.keys().next().value as string); // oldest first
    unknown.set(id, now);
  };

  const call = (path: string, init: RequestInit = {}) =>
    fetch(`${base}${path}`, { ...init, headers, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });

  return {
    viewerCache,
    chatRateLimit,
    cacheSize: () => cache.size,
    unknownSize: () => unknown.size,
    forget: (id) => {
      cache.delete(id);
      unknown.delete(id);
    },
    markEnded: tombstones.markEnded,
    isEnded: tombstones.isEnded,
    async status(id) {
      const hit = cache.get(id);
      if (hit && Date.now() - hit.at < STATUS_TTL_MS) return tombstones.apply(id, hit.value);
      if (hit) cache.delete(id);
      const seen = unknown.get(id);
      if (seen !== undefined && Date.now() - seen < UNKNOWN_TTL_MS) return null;
      if (seen !== undefined) unknown.delete(id);
      const res = await call(`/internal/live/${encodeURIComponent(id)}/status`);
      if (res.status === 404) {
        rememberUnknown(id);
        return null;
      }
      if (!res.ok) throw new Error(`media status ${res.status}`); // i18n-ignore logged only
      const body = (await res.json()) as { data?: { status: LiveStatus; sellerId: string } };
      // The fetch may have been sent before live.ended arrived: never cache or return live for an ended id.
      const value = tombstones.apply(id, body.data ? { status: body.data.status, sellerId: body.data.sellerId } : null);
      // Only a live or ended status is cached: a scheduled one must never block the moment it goes live.
      if (value && value.status !== "scheduled") remember(id, value);
      return value;
    },
    async history(id) {
      const res = await fetch(`${base}/api/media/live/${encodeURIComponent(id)}/messages`, {
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`media history ${res.status}`); // i18n-ignore logged only
      const body = (await res.json()) as { data?: LiveChatMessage[] };
      return Array.isArray(body.data) ? body.data : [];
    },
    async reportViewers(id, count) {
      const res = await call(`/internal/live/${encodeURIComponent(id)}/viewers`, {
        method: "POST",
        body: JSON.stringify({ count }),
      });
      if (!res.ok) throw new Error(`media viewers ${res.status}`); // i18n-ignore logged only
    },
    async flushMessages(id, messages) {
      const res = await call(`/internal/live/${encodeURIComponent(id)}/messages`, {
        method: "POST",
        body: JSON.stringify({ messages }),
      });
      if (!res.ok) throw new Error(`media messages ${res.status}`); // i18n-ignore logged only
    },
  };
}

/** Fakes for tests. */
export function memoryLiveDeps(
  sessions: Record<string, { status: LiveStatus; sellerId: string }> = {},
  messages: Record<string, LiveChatMessage[]> = {},
): LiveDeps & { sessions: typeof sessions; reports: Array<[string, number]>; flushed: Array<[string, LiveChatMessage[]]>; cache: ReturnType<typeof memoryViewerCache> } {
  const cache = memoryViewerCache();
  const tombstones = endedTombstones();
  const reports: Array<[string, number]> = [];
  const flushed: Array<[string, LiveChatMessage[]]> = [];
  return {
    sessions,
    reports,
    flushed,
    chatRateLimit: memoryChatRateLimiter(),
    flushMessages: async (id, msgs) => void flushed.push([id, msgs]),
    cache,
    viewerCache: cache,
    markEnded: tombstones.markEnded,
    isEnded: tombstones.isEnded,
    status: async (id) => tombstones.apply(id, sessions[id] ?? null),
    history: async (id) => messages[id] ?? [],
    reportViewers: async (id, count) => void reports.push([id, count]),
  };
}
