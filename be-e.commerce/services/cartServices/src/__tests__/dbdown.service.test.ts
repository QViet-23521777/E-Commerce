process.env.DATABASE_URL = "postgres://nobody:nobody@127.0.0.1:1/none";

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { closeDb, pingDb } from "../db/client";
import { clearCart, getCart, getSnapshot } from "../services/cart.services";

after(closeDb);

const noLeak = (e: any) => {
  assert.ok(!/Failed query|params:|select |insert |127\.0\.0\.1|ECONNREFUSED|:5432/i.test(e.message), e.message);
  return true;
};

test("a database outage never leaks SQL, params or host", async () => {
  await assert.rejects(getCart("u1"), noLeak);
  await assert.rejects(clearCart("u1"), noLeak);
  await assert.rejects(getSnapshot("u1", "o1"), noLeak);
  await assert.rejects(getCart("u1"), { message: "Database unavailable" });
});

test("pingDb reports false when the database is unreachable", async () => {
  assert.equal(await pingDb(), false);
});
