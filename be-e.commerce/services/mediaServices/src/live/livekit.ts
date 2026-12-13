import { randomUUID } from "node:crypto";
import { AccessToken, WebhookReceiver, type WebhookEvent } from "livekit-server-sdk";
import "../config"; // loads .env

export type LiveConfig = { url: string; apiKey: string; apiSecret: string };

const VIEWER_TTL_SEC = 6 * 60 * 60;
const PUBLISHER_TTL_SEC = 6 * 60 * 60;

/** Read at call time so tests and env reloads are honoured. Null = livestream not configured. */
export function liveConfig(): LiveConfig | null {
  const url = process.env.LIVEKIT_URL ?? "";
  const apiKey = process.env.LIVEKIT_API_KEY ?? "";
  const apiSecret = process.env.LIVEKIT_API_SECRET ?? "";
  if (!url || !apiKey || !apiSecret) return null;
  return { url, apiKey, apiSecret };
}

export class LivekitNotConfigured extends Error {
  static readonly MESSAGE = "Livestream chưa được cấu hình";
  constructor() {
    super(LivekitNotConfigured.MESSAGE);
    this.name = "LivekitNotConfigured";
  }
}

function requireConfig(): LiveConfig {
  const cfg = liveConfig();
  if (!cfg) throw new LivekitNotConfigured();
  return cfg;
}

export const roomName = (sessionId: string) => `live-${sessionId}`;

export async function publisherToken(sessionId: string, sellerId: string, name: string): Promise<string> {
  const cfg = requireConfig();
  const at = new AccessToken(cfg.apiKey, cfg.apiSecret, {
    identity: sellerId,
    name,
    ttl: PUBLISHER_TTL_SEC,
  });
  at.addGrant({
    room: roomName(sessionId),
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
  });
  return at.toJwt();
}

export async function viewerToken(sessionId: string): Promise<{ token: string; identity: string }> {
  const cfg = requireConfig();
  const identity = `viewer-${randomUUID()}`;
  const at = new AccessToken(cfg.apiKey, cfg.apiSecret, { identity, ttl: VIEWER_TTL_SEC });
  at.addGrant({
    room: roomName(sessionId),
    roomJoin: true,
    canPublish: false,
    canPublishData: false,
    canSubscribe: true,
  });
  return { token: await at.toJwt(), identity };
}

/** Throws on a missing/bad signature or a body whose hash does not match. */
export async function verifyWebhook(rawBody: string, authHeader: string | undefined): Promise<WebhookEvent> {
  const cfg = requireConfig();
  return new WebhookReceiver(cfg.apiKey, cfg.apiSecret).receive(rawBody, authHeader);
}
