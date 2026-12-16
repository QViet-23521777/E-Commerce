// Point the service at a database that is not there (each test file runs in
// its own process, so this does not affect the others).
process.env.DATABASE_URL = "postgres://nobody:nobody@127.0.0.1:1/none";

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { closeDb, pingDb } from "../db/client";
import {
  deletePromotion,
  getPromotionByCode,
  getPromotionById,
  listActivePromotions,
  listPromotions,
} from "../services/promotion.service";

after(closeDb);

const noLeak = (e: any) => {
  assert.ok(!/Failed query|params:|select |insert |127\.0\.0\.1|ECONNREFUSED|:5432/i.test(e.message), e.message);
  return true;
};

test("a database outage never leaks SQL, params or host", async () => {
  await assert.rejects(listPromotions({ sellerId: "seller-secret-id" }), noLeak);
  await assert.rejects(listActivePromotions(), noLeak);
  await assert.rejects(getPromotionById(randomUUID()), noLeak);
  await assert.rejects(deletePromotion(randomUUID()), noLeak);
  await assert.rejects(getPromotionByCode("X"), noLeak);
  await assert.rejects(listActivePromotions(), { message: "Database unavailable" });
});

test("pingDb reports false when the database is unreachable", async () => {
  assert.equal(await pingDb(), false);
});
