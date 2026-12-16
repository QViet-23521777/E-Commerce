import { USER_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { getDb } from "../db/client";
import { userProfiles } from "../db/schema";
import { seedRoles } from "../scripts/seed.role";
import {
  addToWishlist,
  getAddresses,
  getWishlist,
  registerUser,
  removeFromWishlist,
  replaceAddresses,
} from "../services/userServices";

before(setupTestDb);
beforeEach(async () => {
  await resetTables(...USER_TABLES);
  await seedRoles();
});
after(teardownTestDb);

const OLD_ID = "65f0a1b2c3d4e5f6a7b8c9d0";
const newUser = async () =>
  (await registerUser({ name: "W", email: `w${Math.random()}@x.com`, password: "Passw0rd!x" })).user;

test("wishlist add is idempotent and keeps insertion order", async () => {
  const user = await newUser();
  await addToWishlist(user.id, "p2");
  await addToWishlist(user.id, "p1");
  assert.deepEqual(await addToWishlist(user.id, "p2"), ["p2", "p1"]);
  assert.equal((await getDb().select().from(userProfiles)).length, 1);
});

test("removeFromWishlist", async () => {
  const user = await newUser();
  await addToWishlist(user.id, "p2");
  await addToWishlist(user.id, "p1");
  assert.deepEqual(await removeFromWishlist(user.id, "p2"), ["p1"]);
  assert.deepEqual(await removeFromWishlist(user.id, "nope"), ["p1"]);

  const empty = await newUser();
  assert.deepEqual(await removeFromWishlist(empty.id, "p1"), []);
  assert.deepEqual(await getWishlist(empty.id), []);
});

test("wishlist guards ids", async () => {
  await assert.rejects(addToWishlist(OLD_ID, "p1"), { message: "USER_NOT_FOUND" });
  await assert.rejects(addToWishlist(randomUUID(), "p1"), { message: "USER_NOT_FOUND" });
  await assert.rejects(replaceAddresses(randomUUID(), []), { message: "USER_NOT_FOUND" });
  assert.deepEqual(await getWishlist("x"), []);
  assert.deepEqual(await removeFromWishlist("x", "p1"), []);
  assert.deepEqual(await getAddresses("x"), []);
});

test("replaceAddresses sanitizes like the Mongo subschema", async () => {
  const user = await newUser();
  const saved = await replaceAddresses(user.id, [
    { isDefault: true, phone: "09", country: "VN", zip: "7", city: "HCM", line1: " 1 A ", name: "N", label: "Home", id: 1, junk: 1 },
  ] as any);
  const expected = { id: 1, label: "Home", name: "N", line1: "1 A", city: "HCM", zip: "7", country: "VN", phone: "09", isDefault: true };
  assert.deepEqual(saved, [expected]);
  assert.deepEqual(Object.keys(saved[0]), Object.keys(expected));

  const read = await getAddresses(user.id);
  assert.deepEqual(read, [expected]);
  assert.deepEqual(Object.keys(read[0]), Object.keys(expected));

  assert.deepEqual(await replaceAddresses(user.id, "x" as any), []);
  const [noDefault] = await replaceAddresses(user.id, [{ id: 2, label: "W" }] as any);
  assert.equal(noDefault.isDefault, false);
});
