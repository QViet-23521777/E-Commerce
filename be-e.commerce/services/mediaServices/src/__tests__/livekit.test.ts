import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

process.env.LIVEKIT_URL = "ws://localhost:7880";
process.env.LIVEKIT_API_KEY = "devkey";
process.env.LIVEKIT_API_SECRET = "secret-secret-secret-secret-1234";

import { liveConfig, roomName, publisherToken, viewerToken, verifyWebhook } from "../live/livekit";

const saved = { ...process.env };
beforeEach(() => {
  process.env.LIVEKIT_URL = saved.LIVEKIT_URL;
  process.env.LIVEKIT_API_KEY = saved.LIVEKIT_API_KEY;
  process.env.LIVEKIT_API_SECRET = saved.LIVEKIT_API_SECRET;
});

test("liveConfig reads env and returns null when any value is empty", () => {
  assert.deepEqual(liveConfig(), {
    url: "ws://localhost:7880",
    apiKey: "devkey",
    apiSecret: "secret-secret-secret-secret-1234",
  });
  process.env.LIVEKIT_API_SECRET = "";
  assert.equal(liveConfig(), null);
  process.env.LIVEKIT_API_SECRET = saved.LIVEKIT_API_SECRET;
  delete process.env.LIVEKIT_URL;
  assert.equal(liveConfig(), null);
});

test("roomName", () => {
  assert.equal(roomName("abc"), "live-abc");
});

test("publisher token grants publish + subscribe", async () => {
  const token = await publisherToken("s1", "seller-1", "Shop A");
  const p = jwt.decode(token) as any;
  assert.equal(p.sub, "seller-1");
  assert.equal(p.iss, "devkey");
  assert.equal(p.name, "Shop A");
  assert.equal(p.video.room, "live-s1");
  assert.equal(p.video.roomJoin, true);
  assert.equal(p.video.canPublish, true);
  assert.equal(p.video.canSubscribe, true);
});

test("viewer token is subscribe-only, 6h, random viewer identity", async () => {
  const a = await viewerToken("s1");
  const b = await viewerToken("s1");
  assert.match(a.identity, /^viewer-/);
  assert.notEqual(a.identity, b.identity);
  const p = jwt.decode(a.token) as any;
  assert.equal(p.sub, a.identity);
  assert.equal(p.video.room, "live-s1");
  assert.equal(p.video.roomJoin, true);
  assert.equal(p.video.canPublish, false);
  assert.equal(p.video.canPublishData, false);
  assert.equal(p.video.canSubscribe, true);
  assert.ok(Math.abs(p.exp - p.nbf - 21600) <= 5, `exp-nbf=${p.exp - p.nbf}`);
});

test("token helpers throw when livekit is not configured", async () => {
  process.env.LIVEKIT_API_KEY = "";
  const msg = { message: "Livestream chưa được cấu hình" };
  await assert.rejects(publisherToken("s1", "u", "n"), msg);
  await assert.rejects(viewerToken("s1"), msg);
  await assert.rejects(verifyWebhook("{}", "x"), msg);
});

test("verifyWebhook accepts a correctly signed body and rejects a wrong key", async () => {
  const body = JSON.stringify({ event: "room_finished", room: { name: "live-s1" }, id: "e1", createdAt: 1 });
  const sign = async (key: string, secret: string) => {
    const { AccessToken } = await import("livekit-server-sdk");
    const { createHash } = await import("node:crypto");
    const at = new AccessToken(key, secret);
    (at as any).sha256 = createHash("sha256").update(body).digest("base64");
    return at.toJwt();
  };
  const ok = await verifyWebhook(body, await sign("devkey", process.env.LIVEKIT_API_SECRET!));
  assert.equal(ok.event, "room_finished");
  assert.equal(ok.room?.name, "live-s1");

  await assert.rejects(verifyWebhook(body, await sign("devkey", "wrong-secret-wrong-secret-wrong-00")));
  await assert.rejects(verifyWebhook(body, undefined as any));

  // valid signature for the original body, but the body was altered afterwards
  const tampered = body.replace("live-s1", "live-s2");
  await assert.rejects(verifyWebhook(tampered, await sign("devkey", process.env.LIVEKIT_API_SECRET!)));
});
