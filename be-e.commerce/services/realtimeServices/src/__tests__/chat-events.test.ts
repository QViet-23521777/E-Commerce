import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { createSocketServer } from "../socket/server";
import { parseChatEvent, deliverChatEvent, ChatEvent } from "../events/chat";

const SECRET = "test-secret";
const ORIGIN = "http://allowed.test";

let cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.reverse()) await fn();
  cleanups = [];
});

const event = (over: Partial<ChatEvent> = {}): ChatEvent => ({
  eventId: "e1",
  type: "message.created",
  conversationId: "c1",
  senderId: "u1",
  recipientId: "u2",
  message: { id: "m1", senderRole: "buyer", text: "hi", createdAt: "2026-12-08T00:00:00.000Z" },
  ...over,
});

test("parseChatEvent accepts a well-formed message.created event", () => {
  const e = event();
  assert.deepEqual(parseChatEvent(JSON.stringify(e)), e);
  assert.deepEqual(parseChatEvent(Buffer.from(JSON.stringify(e))), e);
});

test("parseChatEvent returns null for bad JSON, wrong type, or a missing recipientId", () => {
  assert.equal(parseChatEvent("{not json"), null);
  assert.equal(parseChatEvent(JSON.stringify({ ...event(), type: "message.deleted" })), null);
  const { recipientId: _drop, ...noRecipient } = event();
  assert.equal(parseChatEvent(JSON.stringify(noRecipient)), null);
  assert.equal(parseChatEvent(null), null);
});

test("deliverChatEvent reaches the recipient and the sender's other tabs only", async () => {
  const server = http.createServer();
  const io = createSocketServer(server, { jwtSecret: SECRET, allowedOrigins: [ORIGIN] });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  cleanups.push(() => new Promise<void>((r) => io.close(() => r())));
  const port = (server.address() as AddressInfo).port;

  const clients: Record<string, ClientSocket> = {};
  const got: Record<string, unknown[]> = { u1: [], u2: [], u3: [] };
  for (const id of ["u1", "u2", "u3"]) {
    const c = ioClient(`http://127.0.0.1:${port}`, {
      transports: ["websocket"],
      extraHeaders: { origin: ORIGIN },
      auth: { token: jwt.sign({ userId: id }, SECRET) },
      reconnection: false,
      forceNew: true,
    });
    cleanups.push(() => {
      c.disconnect();
    });
    c.on("chat:message", (p) => got[id].push(p));
    await new Promise<void>((r, j) => {
      c.once("connect", () => r());
      c.once("connect_error", j);
    });
    clients[id] = c;
  }

  const e = event();
  deliverChatEvent(io, e);
  await new Promise((r) => setTimeout(r, 300));

  for (const id of ["u1", "u2"]) {
    assert.equal(got[id].length, 1, id);
    const p = got[id][0] as { conversationId: string; message: { id: string } };
    assert.equal(p.conversationId, "c1");
    assert.equal(p.message.id, e.message.id);
  }
  assert.equal(got.u3.length, 0);
});
