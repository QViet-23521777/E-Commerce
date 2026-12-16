import test from "node:test";
import assert from "node:assert/strict";

import { openapiSpec } from "../openapi";

test("openapi includes core and missing system endpoints", () => {
  assert.ok(openapiSpec.tags?.some((t) => t.name === "Permissions"));
  assert.ok(openapiSpec.tags?.some((t) => t.name === "Inventory"));
  assert.ok(openapiSpec.tags?.some((t) => t.name === "Sellers"));

  const paths = (openapiSpec as any).paths as Record<string, any>;
  assert.ok(paths["/api/permissions/check"]?.post);
  assert.ok(paths["/api/inventory"]?.post);
  assert.ok(paths["/api/recommendations/home"]?.get);
  assert.ok(paths["/api/sellers/create"]?.post);
});

test("openapi lists every hub and shipper endpoint", () => {
  const paths = (openapiSpec as any).paths as Record<string, any>;
  for (const [tag, base, extra] of [
    ["Hub", "/api/hub", { "/scan": "post" }],
    ["Shipper", "/api/shipper", { "/orders/{orderId}/location": "post", "/orders/{orderId}/complete": "post" }],
  ] as const) {
    assert.ok((openapiSpec as any).tags.some((t: any) => t.name === tag));
    const expected = {
      "/login": "post",
      "/refresh-token": "post",
      "/logout": "post",
      "/change-password": "post",
      "/me": "get",
      ...extra,
    };
    for (const [path, method] of Object.entries(expected)) {
      assert.deepEqual(paths[base + path]?.[method]?.tags, [tag], base + path);
    }
  }
});
