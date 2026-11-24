import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { kafkaService } from "../services/kafka.service";

let calls: string[] = [];
let sent: any[] = [];
const svc = kafkaService as any;

const fakeProducer = (connect: () => Promise<unknown>) => ({
  connect: async () => {
    calls.push("connect");
    await connect();
  },
  send: async (record: unknown) => {
    calls.push("send");
    sent.push(record);
  },
  disconnect: async () => {},
});

beforeEach(() => {
  calls = [];
  sent = [];
  svc.connected = false;
});

test("ping connects the producer before sending", async () => {
  svc.producer = fakeProducer(async () => {});
  assert.equal(await kafkaService.ping(), "PONG");
  assert.deepEqual(calls, ["connect", "send"]);
  assert.deepEqual(sent[0].messages[0], { key: "ping", value: '{"type":"ping"}' });
  await kafkaService.ping();
  assert.deepEqual(calls, ["connect", "send", "send"]);
});

test("ping rejects when the producer cannot connect", async () => {
  svc.producer = fakeProducer(async () => {
    throw new Error("down");
  });
  await assert.rejects(kafkaService.ping(), /down/);
  assert.deepEqual(calls, ["connect"]);
});

test("ping gives up after the timeout", async () => {
  svc.producer = fakeProducer(() => new Promise(() => {}));
  const started = Date.now();
  await assert.rejects(kafkaService.ping(), /Kafka ping timeout/);
  assert.ok(Date.now() - started < 5000);
});
