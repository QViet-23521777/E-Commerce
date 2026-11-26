process.env.DATABASE_URL = "postgres://nobody:nobody@127.0.0.1:1/none";

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { closeDb, pingDb } from "../db/client";
import { listCategories } from "../services/category.services";
import { listFeedback } from "../services/feedback.services";
import { getSellerBank } from "../services/sellerBank.services";

after(closeDb);

const noLeak = (e: any) => {
  assert.ok(!/Failed query|params:|select |insert |127\.0\.0\.1|ECONNREFUSED|:5432/i.test(e.message), e.message);
  return true;
};

test("a database outage never leaks SQL, params or host", async () => {
  await assert.rejects(listCategories(), noLeak);
  await assert.rejects(listFeedback(), noLeak);
  await assert.rejects(getSellerBank("s1"), noLeak);
  await assert.rejects(listCategories(), { message: "Database unavailable" });
});

test("pingDb reports false when the database is unreachable", async () => {
  assert.equal(await pingDb(), false);
});
