import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { kafkaService } from "../services/kafka.service";

// /health pings Kafka through a dedicated admin client: it must never write a
// message into the business topic (A1) and must close a connection that only
// finishes after the 3 s timeout.
let calls: string[] = [];
let at: Record<string, number> = {};
const svc = kafkaService as any;

const fakeAdmin = (connect: () => Promise<unknown>) => ({
  connect: async () => {
    calls.push("connect");
    await connect();
    at.connected = Date.now();
  },
  describeCluster: async () => {
    calls.push("describeCluster");
    return { brokers: [] };
  },
  disconnect: async () => {
    calls.push("disconnect");
    at.disconnect = Date.now();
  },
});
const useAdmin = (connect: () => Promise<unknown>) => {
  const admin = fakeAdmin(connect);
  svc.kafka = { admin: () => admin };
};

beforeEach(() => {
  calls = [];
  at = {};
  svc.producer = {
    connect: async () => {},
    send: async () => {
      throw new Error("ping must not produce");
    },
    disconnect: async () => {},
  };
});

const waitFor = async (cond: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
};

test("ping answers PONG via describeCluster", async () => {
  useAdmin(async () => {});
  assert.equal(await kafkaService.ping(), "PONG");
  await waitFor(() => calls.includes("disconnect"));
  assert.deepEqual(calls, ["connect", "describeCluster", "disconnect"]);
});

test("ping never calls producer.send", async () => {
  useAdmin(async () => {});
  await kafkaService.ping();
  assert.ok(!calls.includes("send"));
});

test("ping times out after 3 s when connect hangs", async () => {
  useAdmin(() => new Promise(() => {}));
  const started = Date.now();
  await assert.rejects(kafkaService.ping(), { message: "Kafka ping timeout" });
  assert.ok(Date.now() - started < 4000);
});

test("a late connect is disconnected", async () => {
  useAdmin(() => new Promise((r) => setTimeout(r, 3200)));
  await assert.rejects(kafkaService.ping(), { message: "Kafka ping timeout" });
  await waitFor(() => calls.includes("disconnect"), 1500);
  assert.equal(calls[calls.length - 1], "disconnect", calls.join(","));
  assert.ok(at.connected && at.disconnect >= at.connected, "disconnect only after the late connect resolved");
});
