import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";

process.env.JWT_SECRET = "test_secret";
process.env.INTERNAL_SECRET = "internal_secret";
process.env.INVENTORY_SERVICE_URL = "http://inventory";
process.env.PRODUCT_SERVICE_URL = "http://inventory";
process.env.ALLOWED_ORIGINS = "http://localhost:3100";

// Routes read their base URL when loaded, so load them after the env is set.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createApp } = require("../app") as typeof import("../app");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { CATALOG } = require("../i18n/catalog") as typeof import("../i18n/catalog");

const entry = CATALOG.find((e) => e.en === "Authentication failed")!;
const PATH = "/api/products/top/sale";

async function call(
  upstream: () => Response,
  headers: Record<string, string> = {},
  path = PATH,
  init: RequestInit = {},
) {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => upstream()) as any;
  try {
    return await createApp().request(path, { headers, ...init });
  } finally {
    globalThis.fetch = original;
  }
}

const authFailed = (extra: Record<string, unknown> = {}) => () =>
  Response.json({ success: false, message: "Authentication failed", ...extra }, { status: 401 });

test("answers in vi when Accept-Language is vi", async () => {
  const res = await call(authFailed(), { "accept-language": "vi" });
  assert.equal(res.status, 401);
  const body = (await res.json()) as any;
  assert.equal(body.message, entry.vi);
  assert.equal(body.code, entry.key);
  assert.match(res.headers.get("vary") ?? "", /Accept-Language/i);
});

test("answers in en when Accept-Language is en", async () => {
  const res = await call(authFailed(), { "accept-language": "en" });
  assert.equal(((await res.json()) as any).message, "Authentication failed");
});

test("defaults to vi without the header", async () => {
  const res = await call(authFailed());
  assert.equal(((await res.json()) as any).message, entry.vi);
});

test("translates inside a gzip-compressed response", async () => {
  const res = await call(authFailed({ data: "x".repeat(3000) }), {
    "accept-language": "vi",
    "accept-encoding": "gzip",
  });
  assert.equal(res.headers.get("content-encoding"), "gzip");
  const body = JSON.parse(zlib.gunzipSync(Buffer.from(await res.arrayBuffer())).toString());
  assert.equal(body.message, entry.vi);
});

test("leaves array bodies untouched", async () => {
  const src = [{ message: "Authentication failed" }];
  const res = await call(() => Response.json(src), { "accept-language": "vi" });
  assert.deepEqual((await res.json()) as any, src);
});

test("leaves bodies without message untouched", async () => {
  const src = { success: true, data: [1, 2] };
  const res = await call(() => Response.json(src), { "accept-language": "vi" });
  assert.deepEqual((await res.json()) as any, src);
});

test("passes 204 through", async () => {
  const res = await call(() => new Response(null, { status: 204 }), { "accept-language": "vi" });
  assert.equal(res.status, 204);
});

test("keeps an existing code", async () => {
  const res = await call(authFailed({ code: "X" }), { "accept-language": "vi" });
  const body = (await res.json()) as any;
  assert.equal(body.code, "X");
  assert.equal(body.message, entry.vi);
});

test("keeps unknown messages and adds no code", async () => {
  const res = await call(
    () => Response.json({ success: false, message: "zzz" }, { status: 400 }),
    { "accept-language": "vi" },
  );
  const body = (await res.json()) as any;
  assert.equal(body.message, "zzz");
  assert.ok(!("code" in body));
});

test("CORS preflight allows Accept-Language", async () => {
  const res = await call(
    () => new Response(null),
    {
      origin: "http://localhost:3100",
      "access-control-request-method": "GET",
      "access-control-request-headers": "accept-language",
    },
    PATH,
    { method: "OPTIONS" },
  );
  assert.match(res.headers.get("access-control-allow-headers") ?? "", /Accept-Language/i);
});
