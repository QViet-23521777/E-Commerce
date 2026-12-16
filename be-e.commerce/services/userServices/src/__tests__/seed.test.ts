import { USER_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import argon2 from "argon2";
import { eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { isUuid } from "../db/pgErrors";
import { roles, userProfiles, users } from "../db/schema";
import { seedRoles } from "../scripts/seed.role";
import { seedShops } from "../scripts/seedShops";
import { seedSuperAdmin } from "../scripts/seed.superadmin";

const savedShopPassword = process.env.SEED_SHOP_PASSWORD;
before(setupTestDb);
beforeEach(() => {
  process.env.SEED_SHOP_PASSWORD = "Shop-test-1!";
});
after(() => {
  if (savedShopPassword === undefined) delete process.env.SEED_SHOP_PASSWORD;
  else process.env.SEED_SHOP_PASSWORD = savedShopPassword;
});
beforeEach(async () => {
  await resetTables(...USER_TABLES);
  await seedRoles();
});
after(teardownTestDb);

const manifestPath = path.join(os.tmpdir(), `seeded-shops-${process.pid}.json`);
after(() => fs.rmSync(manifestPath, { force: true }));

test("seedShops writes 50 sellers and is idempotent", async () => {
  const first = await seedShops(manifestPath);
  assert.equal(first.length, 50);
  assert.ok(first.every((s) => isUuid(s.sellerId)));

  const [seller] = await getDb().select().from(roles).where(eq(roles.name, "seller"));
  const rows = await getDb().select().from(users).where(eq(users.roleId, seller.id));
  assert.equal(rows.length, 50);
  assert.ok(rows.every((u) => u.twoFactorEnabled === false && u.isVerified === true));
  assert.equal((await getDb().select().from(userProfiles)).length, 50);

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.length, 50);
  assert.deepEqual(Object.keys(manifest[0]), ["sellerId", "name", "address", "avatar"]);

  const second = await seedShops(manifestPath);
  assert.equal((await getDb().select().from(users)).length, 50);
  assert.deepEqual(
    second.map((s) => s.sellerId),
    first.map((s) => s.sellerId),
  );
});

test("seedShops takes the shop password from the environment", async () => {
  delete process.env.SEED_SHOP_PASSWORD;
  await assert.rejects(seedShops(manifestPath), { message: "SEED_SHOP_PASSWORD is not set in .env" });
  assert.equal((await getDb().select().from(users)).length, 0);

  process.env.SEED_SHOP_PASSWORD = "Shop-test-2!";
  await seedShops(manifestPath);
  const [shop] = await getDb().select().from(users).limit(1);
  assert.ok(await argon2.verify(shop.password, "Shop-test-2!"));
});

test("seedShops creates the seller role when it is missing", async () => {
  await resetTables(...USER_TABLES);
  await seedShops(manifestPath);
  const [seller] = await getDb().select().from(roles).where(eq(roles.name, "seller"));
  assert.ok(seller);
});

test("seedSuperAdmin creates once and needs a password", async () => {
  const saved = process.env.ADMIN_PASSWORD;
  try {
    delete process.env.ADMIN_PASSWORD;
    await assert.rejects(seedSuperAdmin(), { message: "ADMIN_PASSWORD is not set in .env" });

    process.env.ADMIN_PASSWORD = "x";
    assert.equal(await seedSuperAdmin(), "created");
    assert.equal(await seedSuperAdmin(), "exists");

    // "Already exists" is checked before the password, like the old script.
    delete process.env.ADMIN_PASSWORD;
    assert.equal(await seedSuperAdmin(), "exists");
  } finally {
    if (saved === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = saved;
  }
});
