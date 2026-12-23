import { randomUUID } from "node:crypto";
import { AccessToken, RoomServiceClient, WebhookReceiver, type WebhookEvent } from "livekit-server-sdk";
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

/** The slice of LiveKit's RoomService that media needs. Injectable so tests need no LiveKit server. */
export interface RoomClient {
  deleteRoom(room: string): Promise<void>;
}

const DELETE_ROOM_TIMEOUT_MS = 5000;
let roomClient: RoomClient | null = null;
let deleteRoomTimeoutMs = DELETE_ROOM_TIMEOUT_MS;

/**
 * Where media calls LiveKit's server API. LIVEKIT_URL is the browser-facing address (ws://localhost:7880 in
 * dev), which from inside the media container is media itself; LIVEKIT_API_URL is the address media can reach.
 */
export const roomApiUrl = (cfg: LiveConfig): string => process.env.LIVEKIT_API_URL || cfg.url;

/** LiveKit answers not_found when the room is already gone (or never existed: the host never joined). */
const isNotFound = (e: unknown): boolean => {
  const x = e as { code?: unknown; status?: unknown } | null;
  return x?.code === "not_found" || x?.status === 404;
};

/** Swap the room client (tests); null restores the real RoomServiceClient. */
export const setRoomClient = (c: RoomClient | null, timeoutMs = DELETE_ROOM_TIMEOUT_MS): void => {
  roomClient = c;
  deleteRoomTimeoutMs = timeoutMs;
};

/**
 * Best effort: deletes the session's LiveKit room so every participant is disconnected. Never throws and gives up
 * after the timeout. Skipped when LiveKit is not configured.
 */
export async function closeRoom(sessionId: string): Promise<void> {
  const cfg = liveConfig();
  if (!cfg) return;
  const client = roomClient ?? new RoomServiceClient(roomApiUrl(cfg), cfg.apiKey, cfg.apiSecret);
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      client.deleteRoom(roomName(sessionId)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${deleteRoomTimeoutMs} ms`)), deleteRoomTimeoutMs); // i18n-ignore logged only
      }),
    ]);
  } catch (e) {
    if (isNotFound(e)) return;
    console.error(`[media] closing LiveKit room for ${sessionId} failed:`, e instanceof Error ? e.message : e);
  } finally {
    clearTimeout(timer);
  }
}

/** Throws on a missing/bad signature or a body whose hash does not match. */
export async function verifyWebhook(rawBody: string, authHeader: string | undefined): Promise<WebhookEvent> {
  const cfg = requireConfig();
  return new WebhookReceiver(cfg.apiKey, cfg.apiSecret).receive(rawBody, authHeader);
}
