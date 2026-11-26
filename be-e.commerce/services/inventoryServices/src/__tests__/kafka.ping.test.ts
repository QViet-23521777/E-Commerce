import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { kafkaConsumerService } from "../services/kafkaConsumer.service";

// No real Kafka: swap in a fake admin client and a consumer that refuses to subscribe
// (the real error the old ping hit: "Cannot subscribe to topic while consumer is running").
const svc = kafkaConsumerService as any;
const realPingKafka = svc.pingKafka;
const realConsumer = svc.consumer;
afterEach(() => {
  svc.pingKafka = realPingKafka;
  svc.consumer = realConsumer;
});

const fakeAdmin = (connect: () => Promise<void> = async () => {}) => {
  const calls = { connect: 0, describeCluster: 0, disconnect: 0 };
  const admin = {
    connect: async () => {
      calls.connect++;
      await connect();
    },
    describeCluster: async () => {
      calls.describeCluster++;
      return { brokers: [], controller: 1, clusterId: "test" };
    },
    disconnect: async () => {
      calls.disconnect++;
    },
  };
  svc.pingKafka = { admin: () => admin };
  svc.consumer = {
    subscribe: async () => {
      throw new Error("Cannot subscribe to topic while consumer is running");
    },
  };
  return calls;
};

test("ping answers PONG via describeCluster without subscribing", async () => {
  const calls = fakeAdmin();
  assert.equal(await kafkaConsumerService.ping(), "PONG");
  assert.equal(calls.describeCluster, 1);
});

test("ping times out after 3 s when connect hangs", async () => {
  fakeAdmin(() => new Promise(() => {}));
  const started = Date.now();
  await assert.rejects(kafkaConsumerService.ping(), { message: "Kafka ping timeout" });
  assert.ok(Date.now() - started < 4500);
});

test("ping always disconnects the admin client", async () => {
  const ok = fakeAdmin();
  await kafkaConsumerService.ping();
  assert.equal(ok.disconnect, 1);

  const hung = fakeAdmin(() => new Promise(() => {}));
  await kafkaConsumerService.ping().catch(() => {});
  assert.equal(hung.disconnect, 1);
});
