import test from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";

import { ipWhitelist } from "../middleware/ip.whitelist";

const guarded = () => {
  const app = new Hono();
  app.use("/guarded", ipWhitelist);
  app.get("/guarded", (c) => c.json({ ok: true }));
  return app;
};

test("does not trust a client-supplied X-Forwarded-For", async () => {
  process.env.ADMIN_ALLOWED_IPS = "127.0.0.1,::1";

  const res = await guarded().request("/guarded", {
    headers: { "x-forwarded-for": "127.0.0.1" },
  });

  assert.equal(
    res.status,
    403,
    "spoofed X-Forwarded-For was accepted as the client IP",
  );
});

test("does not trust a client-supplied X-Real-IP", async () => {
  process.env.ADMIN_ALLOWED_IPS = "127.0.0.1,::1";

  const res = await guarded().request("/guarded", {
    headers: { "x-real-ip": "127.0.0.1" },
  });

  assert.equal(res.status, 403, "spoofed X-Real-IP was accepted as the client IP");
});

test("fails closed when ADMIN_ALLOWED_IPS is empty", async () => {
  process.env.ADMIN_ALLOWED_IPS = "";

  const res = await guarded().request("/guarded");

  assert.equal(res.status, 403);
});

// Fake socket for app.request(): getConnInfo reads env.incoming.socket.
const from = (remoteAddress: string) => ({ incoming: { socket: { remoteAddress } } });

test("lets every caller through when ADMIN_IP_WHITELIST_ENABLED=false", async () => {
  process.env.ADMIN_ALLOWED_IPS = "127.0.0.1";
  process.env.ADMIN_IP_WHITELIST_ENABLED = "false";
  try {
    const res = await guarded().request("/guarded", {}, from("198.51.100.9"));
    assert.equal(res.status, 200);
  } finally {
    delete process.env.ADMIN_IP_WHITELIST_ENABLED;
  }
});

test("checks CF-Connecting-IP when the request comes from a trusted proxy", async () => {
  process.env.ADMIN_ALLOWED_IPS = "203.0.113.7";
  process.env.TRUSTED_PROXY_IPS = "172.18.0.250";
  try {
    const allowed = await guarded().request(
      "/guarded",
      { headers: { "cf-connecting-ip": "203.0.113.7" } },
      from("::ffff:172.18.0.250"),
    );
    assert.equal(allowed.status, 200);

    // The proxy's own address is not on the list, so a missing header is refused.
    const bare = await guarded().request("/guarded", {}, from("172.18.0.250"));
    assert.equal(bare.status, 403);
  } finally {
    delete process.env.TRUSTED_PROXY_IPS;
  }
});

// Tailscale Funnel's proxy sets X-Forwarded-For instead of CF-Connecting-IP.
test("reads the last X-Forwarded-For entry when a trusted proxy sends no CF-Connecting-IP", async () => {
  process.env.ADMIN_ALLOWED_IPS = "203.0.113.7";
  process.env.TRUSTED_PROXY_IPS = "172.18.0.250";
  try {
    const allowed = await guarded().request(
      "/guarded",
      { headers: { "x-forwarded-for": "203.0.113.7" } },
      from("172.18.0.250"),
    );
    assert.equal(allowed.status, 200);

    // Entries before the last one come from the visitor and can be forged.
    const spoofed = await guarded().request(
      "/guarded",
      { headers: { "x-forwarded-for": "203.0.113.7, 198.51.100.9" } },
      from("172.18.0.250"),
    );
    assert.equal(spoofed.status, 403, "a forged leading X-Forwarded-For entry was trusted");
  } finally {
    delete process.env.TRUSTED_PROXY_IPS;
  }
});

test("prefers CF-Connecting-IP over X-Forwarded-For from a trusted proxy", async () => {
  process.env.ADMIN_ALLOWED_IPS = "203.0.113.7";
  process.env.TRUSTED_PROXY_IPS = "172.18.0.250";
  try {
    const res = await guarded().request(
      "/guarded",
      { headers: { "cf-connecting-ip": "198.51.100.9", "x-forwarded-for": "203.0.113.7" } },
      from("172.18.0.250"),
    );
    assert.equal(res.status, 403);
  } finally {
    delete process.env.TRUSTED_PROXY_IPS;
  }
});

test("ignores CF-Connecting-IP sent by anyone other than a trusted proxy", async () => {
  process.env.ADMIN_ALLOWED_IPS = "203.0.113.7";
  process.env.TRUSTED_PROXY_IPS = "172.18.0.250";
  try {
    const res = await guarded().request(
      "/guarded",
      { headers: { "cf-connecting-ip": "203.0.113.7" } },
      from("198.51.100.9"),
    );
    assert.equal(res.status, 403);
  } finally {
    delete process.env.TRUSTED_PROXY_IPS;
  }
});
