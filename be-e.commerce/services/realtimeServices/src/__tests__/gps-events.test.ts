import { test } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "socket.io";
import { parseGpsMessage, deliverGps, GpsMessage } from "../events/gps";
import { userRoom } from "../socket/server";

const msg = (over: Partial<GpsMessage> = {}): GpsMessage => ({
  orderId: "o1",
  buyerId: "buyer",
  sellerIds: ["seller"],
  lat: 10.78,
  lng: 106.7,
  at: "2026-12-08T00:00:00.000Z",
  ...over,
});

function fakeIo() {
  const calls: Array<{ rooms: string[]; event: string; payload: unknown }> = [];
  const io = {
    to(rooms: string[]) {
      return { emit: (event: string, payload: unknown) => calls.push({ rooms, event, payload }) };
    },
  } as unknown as Server;
  return { io, calls };
}

test("a valid gps message reaches the buyer and seller rooms without buyerId/sellerIds", () => {
  const m = parseGpsMessage(JSON.stringify(msg({ sellerIds: ["seller", "buyer"] })));
  assert.ok(m);
  const { io, calls } = fakeIo();
  deliverGps(io, m);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].event, "tracking:gps");
  assert.deepEqual([...calls[0].rooms].sort(), [userRoom("buyer"), userRoom("seller")].sort());
  assert.deepEqual(calls[0].payload, { orderId: "o1", lat: 10.78, lng: 106.7, at: "2026-12-08T00:00:00.000Z" });
});

test("malformed json, missing buyerId or lat 999 is dropped", () => {
  assert.equal(parseGpsMessage("{not json"), null);
  assert.equal(parseGpsMessage("null"), null);
  assert.equal(parseGpsMessage(JSON.stringify({ ...msg(), buyerId: "" })), null);
  assert.equal(parseGpsMessage(JSON.stringify({ ...msg(), buyerId: undefined })), null);
  assert.equal(parseGpsMessage(JSON.stringify({ ...msg(), orderId: "" })), null);
  assert.equal(parseGpsMessage(JSON.stringify({ ...msg(), at: undefined })), null);
  assert.equal(parseGpsMessage(JSON.stringify({ ...msg(), lat: 999 })), null);
  assert.equal(parseGpsMessage(JSON.stringify({ ...msg(), lng: -181 })), null);
  assert.equal(parseGpsMessage(JSON.stringify({ ...msg(), lat: "10" })), null);
  assert.equal(parseGpsMessage(JSON.stringify({ ...msg(), lat: null })), null);
  assert.equal(parseGpsMessage(JSON.stringify({ ...msg(), sellerIds: "s" })), null);
  assert.equal(parseGpsMessage(JSON.stringify({ ...msg(), sellerIds: [1] })), null);
  assert.deepEqual(parseGpsMessage(JSON.stringify(msg({ sellerIds: [] }))), msg({ sellerIds: [] }));
});
