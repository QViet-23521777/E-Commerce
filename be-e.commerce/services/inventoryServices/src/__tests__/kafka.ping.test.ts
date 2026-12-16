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

const waitFor = async (cond: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
};

test("ping disconnects the admin client after answering", async () => {
  const ok = fakeAdmin();
  await kafkaConsumerService.ping();
  await waitFor(() => ok.disconnect === 1);
  assert.equal(ok.disconnect, 1);
});

// I2: disconnecting while connect is still pending left a connection that
// completes late open. Close it once connect settles.
test("a late connect is disconnected", async () => {
  let connectedAt = 0;
  const calls = fakeAdmin(async () => {
    await new Promise((r) => setTimeout(r, 3200));
    connectedAt = Date.now();
  });
  let disconnectedAt = 0;
  const admin = svc.pingKafka.admin();
  const realDisconnect = admin.disconnect;
  admin.disconnect = async () => {
    disconnectedAt = Date.now();
    return realDisconnect();
  };
  await assert.rejects(kafkaConsumerService.ping(), { message: "Kafka ping timeout" });
  await waitFor(() => calls.disconnect === 1, 1500);
  assert.equal(calls.disconnect, 1);
  assert.ok(connectedAt > 0 && disconnectedAt >= connectedAt, "disconnect only after the late connect resolved");
});
