import { test } from "node:test";
import assert from "node:assert/strict";
import { lastDelivery } from "../lib/deliveryAddress.ts";

const address = { fullName: "An Lê", phone: "0901", line1: "12 Nguyễn Văn Linh", city: "HCM", zip: "", lat: 10.7, lng: 106.7 };

test("a first order has no address to reuse", () => {
  assert.equal(lastDelivery([]), null);
  assert.equal(lastDelivery([{ shippingAddress: null }]), null);
});

test("the newest complete address wins, whatever order the list comes in", () => {
  const old = { createdAt: "2026-12-01T00:00:00Z", shippingAddress: { ...address, line1: "cũ" } };
  const recent = { createdAt: "2026-12-20T00:00:00Z", shippingAddress: address };
  assert.deepEqual(lastDelivery([old, recent]), address);
  assert.deepEqual(lastDelivery([recent, old]), address);
});

test("an address without a map location or a required field is passed over", () => {
  const good = { createdAt: "2026-12-01T00:00:00Z", shippingAddress: address };
  const later = "2026-12-20T00:00:00Z";
  for (const bad of [{ lat: null, lng: null }, { phone: " " }, { city: null }, { lat: 200 }]) {
    assert.deepEqual(lastDelivery([{ createdAt: later, shippingAddress: { ...address, ...bad } }, good]), address);
  }
  assert.equal(lastDelivery([{ shippingAddress: { ...address, lat: 0, lng: 0 } }])?.lat, 0);
});
