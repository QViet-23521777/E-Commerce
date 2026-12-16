// Point the service at a database that is not there (each test file runs in
// its own process, so this does not affect the others).
process.env.DATABASE_URL = "postgres://nobody:nobody@127.0.0.1:1/none";
process.env.JWT_SECRET ??= "test-secret";
process.env.JWT_REFRESH_SECRET ??= "test-refresh";

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeDb, pingDb } from "../db/client";
import { checkPermission } from "../services/action.permision.services";
import { listUsers } from "../services/admin.services";
import { getUserByEmail, getUserProfile } from "../services/userServices";

after(closeDb);

const noLeak = (err: Error) => {
  assert.ok(!/Failed query|params:|select |127\.0\.0\.1|ECONNREFUSED/i.test(err.message), err.message);
  return true;
};

test("a database outage never leaks SQL, params or host", async () => {
  await assert.rejects(getUserProfile(randomUUID()), noLeak);
  await assert.rejects(getUserByEmail("a@b.c"), noLeak);
  await assert.rejects(listUsers(), noLeak);
  await assert.rejects(checkPermission(randomUUID(), "product:create"), noLeak);
});

test("pingDb reports false when the database is unreachable", async () => {
  assert.equal(await pingDb(), false);
});
