import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { ChatEvent, disconnectChatEvents, publishChatEvent, setChatEventPublisher } from "../events/publisher";

const event: ChatEvent = {
  eventId: "e1",
  type: "message.created",
  conversationId: "c1",
  senderId: "b1",
  recipientId: "s1",
  message: { id: "m1", senderRole: "buyer", text: "hi", createdAt: new Date().toISOString() },
};

const saved = process.env.KAFKA_BROKER;
afterEach(async () => {
  if (saved === undefined) delete process.env.KAFKA_BROKER;
  else process.env.KAFKA_BROKER = saved;
  await disconnectChatEvents();
});

test("an unreachable broker fails the publish fast and the next publish tries again", async () => {
  setChatEventPublisher(null);
  process.env.KAFKA_BROKER = "127.0.0.1:1";
  for (const attempt of [1, 2]) {
    const started = Date.now();
    await assert.rejects(publishChatEvent(event));
    const took = Date.now() - started;
    assert.ok(took < 5000, `attempt ${attempt} took ${took} ms`);
  }
});
