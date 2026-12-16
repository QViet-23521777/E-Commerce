import { test } from "node:test";
import assert from "node:assert/strict";
import { isStaffKind, kindFromPath } from "../lib/auth.ts";

test("kindFromPath: each portal has its own session slot", () => {
  for (const [path, kind] of [
    ["/hub", "hub"],
    ["/hub/login", "hub"],
    ["/shipper", "shipper"],
    ["/shipper/login", "shipper"],
    ["/shop/dashboard", "shop"],
    ["/admin", "admin"],
    ["/", "user"],
    ["/hubcap", "user"],
    ["/shippers", "user"],
  ]) {
    assert.equal(kindFromPath(path), kind, path);
  }
});

test("isStaffKind: only the hub and shipper portals go without chat, calls and socket", () => {
  assert.deepEqual((["user", "shop", "admin", "hub", "shipper"] as const).filter(isStaffKind), ["hub", "shipper"]);
});
