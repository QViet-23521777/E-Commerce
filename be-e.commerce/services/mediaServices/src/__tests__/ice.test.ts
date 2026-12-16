import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { getIceServers, resetIceCache, setIceFetch } from "../ice/servers";

const STUN = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];
const TURN = { urls: ["turn:t.example:443"], username: "u", credential: "c" };
const KEYS = ["TURN_PROVIDER", "TURN_APP", "TURN_API_KEY"] as const;

let calls: { url: string; init?: RequestInit }[];

function mockFetch(status: number, body: unknown) {
  setIceFetch((async (url: any, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch);
}

beforeEach(() => {
  calls = [];
  resetIceCache();
  for (const k of KEYS) delete process.env[k];
});
afterEach(() => {
  setIceFetch(null);
  resetIceCache();
  for (const k of KEYS) delete process.env[k];
});

describe("ice servers", () => {
  it("no provider → two google stun entries", async () => {
    assert.deepEqual(await getIceServers(), STUN);
  });

  it("metered → stun + fetched servers, URL contains app and key", async () => {
    process.env.TURN_PROVIDER = "metered";
    process.env.TURN_APP = "myapp";
    process.env.TURN_API_KEY = "k123";
    mockFetch(200, [TURN]);
    assert.deepEqual(await getIceServers(), [...STUN, TURN]);
    assert.equal(calls[0].url, "https://myapp.metered.live/api/v1/turn/credentials?apiKey=k123");
  });

  it("cloudflare → POST with bearer, stun + iceServers", async () => {
    process.env.TURN_PROVIDER = "cloudflare";
    process.env.TURN_APP = "keyid";
    process.env.TURN_API_KEY = "secret";
    mockFetch(201, { iceServers: [TURN] });
    assert.deepEqual(await getIceServers(), [...STUN, TURN]);
    assert.equal(
      calls[0].url,
      "https://rtc.live.cloudflare.com/v1/turn/keys/keyid/credentials/generate-ice-servers",
    );
    assert.equal(calls[0].init?.method, "POST");
    assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, "Bearer secret");
    assert.equal(calls[0].init?.body, JSON.stringify({ ttl: 86400 }));
  });

  it("second call within TTL does not fetch again", async () => {
    process.env.TURN_PROVIDER = "metered";
    process.env.TURN_APP = "a";
    process.env.TURN_API_KEY = "k";
    mockFetch(200, [TURN]);
    await getIceServers();
    await getIceServers();
    assert.equal(calls.length, 1);
  });

  it("provider 500 → stun only", async () => {
    process.env.TURN_PROVIDER = "metered";
    process.env.TURN_APP = "a";
    process.env.TURN_API_KEY = "k";
    mockFetch(500, { error: "boom" });
    assert.deepEqual(await getIceServers(), STUN);
  });

  it("unknown provider name → stun only", async () => {
    process.env.TURN_PROVIDER = "twilio";
    mockFetch(200, [TURN]);
    assert.deepEqual(await getIceServers(), STUN);
    assert.equal(calls.length, 0);
  });
});
