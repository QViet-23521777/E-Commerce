import { USER_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { eq, sql } from "drizzle-orm";
import { getDb, pingDb } from "../db/client";
import { rethrowDb } from "../db/pgErrors";
import { adminInvites, roles, userProfiles, userWishlist, users } from "../db/schema";

before(setupTestDb);
beforeEach(() => resetTables(...USER_TABLES));
after(teardownTestDb);

const makeUser = async (email = "a@b.c") => {
  const [role] = await getDb().insert(roles).values({ name: "user" }).returning();
  const [user] = await getDb()
    .insert(users)
    .values({ name: "a", email, password: "x", roleId: role.id })
    .returning();
  return user;
};

test("pingDb is true", async () => {
  assert.equal(await pingDb(), true);
});

test("migrations created the six user tables", async () => {
  const res = await getDb().execute(
    sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
  );
  assert.deepEqual(
    res.rows.map((r) => r.table_name),
    ["admin_invites", "role_permissions", "roles", "user_profiles", "user_wishlist", "users"],
  );
});

test("a second profile for the same user is rejected", async () => {
  const user = await makeUser();
  await getDb().insert(userProfiles).values({ userId: user.id });
  await assert.rejects(getDb().insert(userProfiles).values({ userId: user.id }));
});

test("deleting a user cascades to profile and wishlist and nulls invites", async () => {
  const user = await makeUser();
  await getDb().insert(userProfiles).values({ userId: user.id });
  await getDb().insert(userWishlist).values({ userId: user.id, productId: "p1" });
  await getDb()
    .insert(adminInvites)
    .values({ name: "n", email: "i@b.c", token: "t", createdBy: user.id });

  await getDb().delete(users).where(eq(users.id, user.id));

  assert.equal((await getDb().select().from(userProfiles)).length, 0);
  assert.equal((await getDb().select().from(userWishlist)).length, 0);
  const [invite] = await getDb().select().from(adminInvites);
  assert.equal(invite.createdBy, null);
});

test("pool sets statement and lock timeouts", async () => {
  const res = await getDb().execute(
    sql`select current_setting('statement_timeout') as s, current_setting('lock_timeout') as l`,
  );
  assert.equal(res.rows[0].s, "10s");
  assert.equal(res.rows[0].l, "5s");
});

test("rethrowDb keeps the code but drops the SQL", async () => {
  await makeUser("dup@b.c");
  const [role] = await getDb().select().from(roles);
  let caught: unknown;
  try {
    await getDb().insert(users).values({ name: "b", email: "dup@b.c", password: "x", roleId: role.id });
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, "duplicate insert should fail");
  assert.throws(
    () => rethrowDb(caught),
    (e: Error & { code?: string }) => {
      assert.equal(e.code, "23505");
      assert.ok(!/insert|params:/i.test(e.message), e.message);
      return true;
    },
  );

  const connErr = Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432"), { code: "ECONNREFUSED" });
  assert.throws(() => rethrowDb(connErr), { message: "Database unavailable" });
});
