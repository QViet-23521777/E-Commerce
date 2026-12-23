import { USER_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import argon2 from "argon2";
import { eq, like } from "drizzle-orm";
import { getDb } from "../db/client";
import { users } from "../db/schema";
import { getRoleName } from "../services/role.services";
import { seedRoles } from "../scripts/seed.role";
import { seedStaffAccounts } from "../scripts/seedStaffAccounts";

const saved = process.env.SEED_STAFF_PASSWORD;
before(setupTestDb);
beforeEach(async () => {
  process.env.SEED_STAFF_PASSWORD = "Staff-test-1!";
  await resetTables(...USER_TABLES);
  await seedRoles();
});
after(async () => {
  if (saved === undefined) delete process.env.SEED_STAFF_PASSWORD;
  else process.env.SEED_STAFF_PASSWORD = saved;
  await teardownTestDb();
});

const accounts = () => getDb().select().from(users).where(like(users.email, "%@seed.hub"));

test("creates exactly 52 accounts: 20 hub staff, 22 trucks, 10 shippers", async () => {
  const m = await seedStaffAccounts();
  const count = (f: (e: (typeof m)[number]) => boolean) => m.filter(f).length;
  assert.deepEqual(
    [m.length, count((e) => e.role === "hub_staff"), count((e) => e.kind === "truck"), count((e) => e.kind === "shipper")],
    [52, 20, 22, 10],
  );
  assert.ok(!m.some((e) => e.role === "hub_staff" && ["HCM-Q7", "DNAI"].includes(e.hubCode)));
  assert.equal((await accounts()).length, 52);
  const [dn] = await getDb().select().from(users).where(eq(users.email, "xe.dn@seed.hub"));
  assert.equal(await getRoleName(dn.roleId), "shipper");
  assert.ok(await argon2.verify(dn.password, "Staff-test-1!"));
  const [kho] = await getDb().select().from(users).where(eq(users.email, "kho.hn-sort@seed.hub"));
  assert.equal(await getRoleName(kho.roleId), "hub_staff");
});

test("running twice adds nothing, returns the same ids, and keeps passwords and bans", async () => {
  const first = await seedStaffAccounts();
  await getDb().update(users).set({ isActive: false, password: "changed" }).where(eq(users.email, "xe.dn@seed.hub"));
  process.env.SEED_STAFF_PASSWORD = "Another-1!";
  assert.deepEqual(await seedStaffAccounts(), first);
  assert.equal((await accounts()).length, 52);
  const [dn] = await getDb().select().from(users).where(eq(users.email, "xe.dn@seed.hub"));
  assert.deepEqual([dn.isActive, dn.password], [false, "changed"]);
});

test("refuses to run without SEED_STAFF_PASSWORD", async () => {
  delete process.env.SEED_STAFF_PASSWORD;
  await assert.rejects(seedStaffAccounts, /SEED_STAFF_PASSWORD/);
  assert.equal((await accounts()).length, 0);
});

test("run as a process, the whole stdout parses as JSON", () => {
  const script = path.join(__dirname, "../scripts/seedStaffAccounts.ts");
  const run = spawnSync(process.execPath, ["-r", "ts-node/register/transpile-only", script], {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL, SEED_STAFF_PASSWORD: "Staff-test-1!" },
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).length, 52);
});
