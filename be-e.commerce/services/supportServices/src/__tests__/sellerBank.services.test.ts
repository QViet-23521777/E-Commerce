import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { count } from "drizzle-orm";
import { resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
import { getDb } from "../db/client";
import { sellerBanks } from "../db/schema";
import { getSellerBank, saveSellerBank } from "../services/sellerBank.services";

before(setupTestDb);
beforeEach(() => resetTables("seller_banks"));
after(teardownTestDb);

test("getSellerBank returns an empty shell when nothing is saved", async () => {
  assert.deepEqual(await getSellerBank("seller-1"), {
    sellerId: "",
    bankName: "",
    accountNo: "",
  });
});

test("saveSellerBank trims and returns the saved profile", async () => {
  const saved = await saveSellerBank("seller-1", { bankName: " VCB ", accountNo: " 0123 " });
  assert.equal(saved.sellerId, "seller-1");
  assert.equal(saved.bankName, "VCB");
  assert.equal(saved.accountNo, "0123");
  assert.ok(saved.updatedAt instanceof Date);
});

test("saveSellerBank upserts: one row per seller, latest values, updatedAt moves", async () => {
  const first = await saveSellerBank("seller-1", { bankName: "VCB", accountNo: "1" });
  await new Promise((r) => setTimeout(r, 10));
  const second = await saveSellerBank("seller-1", { bankName: "ACB", accountNo: "2" });

  const [{ n }] = await getDb().select({ n: count() }).from(sellerBanks);
  assert.equal(n, 1);
  assert.deepEqual(
    { bankName: second.bankName, accountNo: second.accountNo },
    { bankName: "ACB", accountNo: "2" },
  );
  assert.ok(second.updatedAt!.getTime() > first.updatedAt!.getTime());
  assert.equal((await getSellerBank("seller-1")).bankName, "ACB");
});
