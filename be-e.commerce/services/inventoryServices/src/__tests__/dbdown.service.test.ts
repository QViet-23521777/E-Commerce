// Point the service at a database that is not there (each test file runs in
// its own process, so this does not affect the others).
process.env.DATABASE_URL = "postgres://nobody:nobody@127.0.0.1:1/none";

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeDb, pingDb } from "../db/client";
import { redisService } from "../services/redis.service";
import { findInventoriesByName, findInventoryById, getInventoryBySellerId } from "../services/inventory.services";
import { reportReview } from "../services/product.services";

after(closeDb);
// This file finishes before ioredis has connected; quitting then throws "Connection is closed".
after(() => redisService.disconnect().catch(() => {}));

const noLeak = (err: Error) => {
  assert.ok(!/Failed query|params:|select |127\.0\.0\.1|ECONNREFUSED/i.test(err.message), err.message);
  return true;
};

test("a database outage never leaks SQL, params or host", async () => {
  await assert.rejects(findInventoryById(randomUUID()), noLeak);
  await assert.rejects(findInventoriesByName("x"), noLeak);
  await assert.rejects(getInventoryBySellerId("s1"), noLeak);
  await assert.rejects(reportReview(randomUUID(), randomUUID()), noLeak);
});

test("pingDb reports false when the database is unreachable", async () => {
  assert.equal(await pingDb(), false);
});
