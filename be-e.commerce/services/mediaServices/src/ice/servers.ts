export type RTCIceServerLike = { urls: string | string[]; username?: string; credential?: string };

const STUN: RTCIceServerLike[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

const TIMEOUT_MS = 5_000;
const FAILURE_TTL_MS = 60_000;
const HOUR = 3_600_000;

let fetchFn: typeof fetch | null = null;
let cache: { key: string; servers: RTCIceServerLike[]; expires: number } | null = null;

export function setIceFetch(fn: typeof fetch | null): void {
  fetchFn = fn;
}

export function resetIceCache(): void {
  cache = null;
}

async function fetchProvider(
  provider: string,
  app: string,
  apiKey: string,
): Promise<{ servers: RTCIceServerLike[]; ttl: number } | null> {
  const doFetch = fetchFn ?? fetch;
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  if (provider === "metered") {
    const res = await doFetch(
      `https://${app}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(apiKey)}`,
      { signal },
    );
    if (!res.ok) throw new Error(`metered responded ${res.status}`); // i18n-ignore logged only
    const body = await res.json();
    if (!Array.isArray(body)) throw new Error("metered returned unexpected body"); // i18n-ignore logged only
    return { servers: body, ttl: HOUR };
  }
  if (provider === "cloudflare") {
    const res = await doFetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(app)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: 86400 }),
        signal,
      },
    );
    if (!res.ok) throw new Error(`cloudflare responded ${res.status}`); // i18n-ignore logged only
    const body = (await res.json()) as { iceServers?: RTCIceServerLike[] };
    if (!Array.isArray(body.iceServers)) throw new Error("cloudflare returned unexpected body"); // i18n-ignore logged only
    return { servers: body.iceServers, ttl: 23 * HOUR };
  }
  return null;
}

export async function getIceServers(): Promise<RTCIceServerLike[]> {
  const provider = (process.env.TURN_PROVIDER ?? "").trim().toLowerCase();
  if (!provider) return STUN;

  const app = process.env.TURN_APP ?? "";
  const apiKey = process.env.TURN_API_KEY ?? "";
  const key = `${provider}|${app}|${apiKey}`;
  if (cache && cache.key === key && cache.expires > Date.now()) return cache.servers;

  try {
    const got = await fetchProvider(provider, app, apiKey);
    if (!got) {
      console.error(`[media] unknown TURN_PROVIDER "${provider}", using STUN only`);
      return STUN;
    }
    const servers = [...STUN, ...got.servers];
    cache = { key, servers, expires: Date.now() + got.ttl };
    return servers;
  } catch (e) {
    console.error("[media] TURN fetch failed, using STUN only:", e instanceof Error ? e.message : e);
    cache = { key, servers: STUN, expires: Date.now() + FAILURE_TTL_MS };
    return STUN;
  }
}
