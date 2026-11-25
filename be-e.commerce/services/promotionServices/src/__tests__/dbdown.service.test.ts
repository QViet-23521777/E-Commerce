// Point the service at a database that is not there (each test file runs in
// its own process, so this does not affect the others).
process.env.DATABASE_URL = "postgres://nobody:nobody@127.0.0.1:1/none";

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeDb } from "../db/client";
import {
  deletePromotion,
  getPromotionById,
  listActivePromotions,
  listPromotions,
} from "../services/promotion.service";

after(closeDb);

const noSqlLeak = (err: Error) => {
  assert.ok(!/Failed query|params:|select /i.test(err.message), err.message);
  return true;
};

test("a database outage never leaks SQL or params to the caller", async () => {
  await assert.rejects(listPromotions({ sellerId: "seller-secret-id" }), noSqlLeak);
  await assert.rejects(listActivePromotions(), noSqlLeak);
  await assert.rejects(getPromotionById(randomUUID()), noSqlLeak);
  await assert.rejects(deletePromotion(randomUUID()), noSqlLeak);
});
