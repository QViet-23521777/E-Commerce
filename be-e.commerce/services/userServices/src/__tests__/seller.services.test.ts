import { USER_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";

import { after, before, beforeEach, mock, test } from "node:test";
import * as roleServices from "../services/role.services";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { getDb } from "../db/client";
import { userProfiles, userWishlist, users } from "../db/schema";
import { seedRoles } from "../scripts/seed.role";
import { getRoleId, getRoleName } from "../services/role.services";
import {
  createSellerAccount,
  deleteSellerAccount,
  getSellerProfile,
  getSellerPublicProfile,
  updateSellerProfile,
  verifySeller,
} from "../services/seller.services";
import { addToWishlist, ensureProfile, registerUser } from "../services/userServices";

before(setupTestDb);
beforeEach(async () => {
  await resetTables(...USER_TABLES);
  await seedRoles();
});
after(teardownTestDb);

const OLD_ID = "65f0a1b2c3d4e5f6a7b8c9d0";
const newUser = async () =>
  (await registerUser({ name: "S", email: `s${Math.random()}@x.com`, password: "Passw0rd!x" })).user;
const row = async (id: string) => (await getDb().select().from(users).where(eq(users.id, id)))[0];

const becomeSeller = async (id: string) => {
  const { otp } = await createSellerAccount({ userId: id, address: "A", phone: "P" });
  return verifySeller(id, otp);
};

test("createSellerAccount checks role and input", async () => {
  const user = await newUser();
  await assert.rejects(createSellerAccount({ userId: user.id, address: "", phone: "P" }), {
    message: "ADDRESS_REQUIRED",
  });
  await assert.rejects(createSellerAccount({ userId: user.id, address: "A", phone: "" }), {
    message: "PHONE_REQUIRED",
  });
  await assert.rejects(createSellerAccount({ userId: OLD_ID, address: "A", phone: "P" }), {
    message: "USER_NOT_FOUND",
  });

  const { otp } = await createSellerAccount({ userId: user.id, address: "A", phone: "P" });
  assert.match(otp, /^\d{6}$/);
  assert.equal((await row(user.id)).otp, otp);

  await verifySeller(user.id, otp);
  await assert.rejects(createSellerAccount({ userId: user.id, address: "A", phone: "P" }), {
    message: "USER_ALREADY_A_SELLER",
  });
});

test("a staff account cannot turn itself into a shop", async () => {
  const user = await newUser();
  await getDb()
    .update(users)
    .set({ roleId: (await getRoleId("hub_staff"))!, otp: "123456" })
    .where(eq(users.id, user.id));
  await assert.rejects(createSellerAccount({ userId: user.id, address: "A", phone: "P" }), {
    message: "BUYER_ACCOUNT_REQUIRED",
  });
  await assert.rejects(verifySeller(user.id, "123456"), { message: "BUYER_ACCOUNT_REQUIRED" });
  assert.equal(await getRoleName((await row(user.id)).roleId), "hub_staff");
});

test("verifySeller switches role and keeps one profile", async () => {
  const user = await newUser();
  await ensureProfile(user.id);
  const { otp } = await createSellerAccount({ userId: user.id, address: "A", phone: "P" });
  await assert.rejects(verifySeller(user.id, "000000"), { message: "INVALID_OTP" });

  const res = await verifySeller(user.id, otp);
  assert.ok(res.tokens.accessToken);
  assert.equal((await getDb().select().from(userProfiles)).length, 1);
  const stored = await row(user.id);
  assert.equal(await getRoleName(stored.roleId), "seller");
  assert.equal(stored.otp, null);
  assert.equal(stored.refreshToken, res.tokens.refreshToken);
});

test("verifySeller rejects a missing otp when none is stored", async () => {
  // A fresh account has otp NULL in Postgres; null !== null was false, so a
  // JSON null used to pass the check and hand out tokens for any user id.
  const user = await newUser();
  assert.equal((await row(user.id)).otp, null);
  for (const otp of [null, undefined, ""]) {
    await assert.rejects(verifySeller(user.id, otp as any), { message: "INVALID_OTP" });
  }
  assert.equal(await getRoleName((await row(user.id)).roleId), "user");
});

test("verifySeller answers USER_NOT_FOUND when the user is deleted mid-call", async () => {
  const user = await newUser();
  const { otp } = await createSellerAccount({ userId: user.id, address: "A", phone: "P" });
  // Delete the account after verifySeller has loaded it but before its transaction.
  const realGetRoleId = roleServices.getRoleId;
  const spy = mock.method(roleServices, "getRoleId", async (...args: Parameters<typeof realGetRoleId>) => {
    await getDb().delete(users).where(eq(users.id, user.id));
    return realGetRoleId(...args);
  });
  try {
    await assert.rejects(verifySeller(user.id, otp), { message: "USER_NOT_FOUND" });
  } finally {
    spy.mock.restore();
  }
});

test("profile view keeps the Mongo shape", async () => {
  const user = await newUser();
  await addToWishlist(user.id, "p1");
  await becomeSeller(user.id);

  const view = await getSellerProfile(user.id);
  assert.deepEqual(Object.keys(view), [
    "_id",
    "userId",
    "addresses",
    "createdAt",
    "preferences",
    "productId",
    "searchHistory",
    "updatedAt",
  ]);
  assert.equal(view.userId, user.id);
  assert.deepEqual(view.productId, ["p1"]);
  assert.ok(!("__v" in view));
  assert.ok(!("walletId" in view));
});

test("updateSellerProfile ignores protected fields", async () => {
  const user = await newUser();
  await addToWishlist(user.id, "p1");
  await becomeSeller(user.id);

  const view = await updateSellerProfile(user.id, {
    phone: " 09 ",
    userId: "evil",
    _id: "x",
    productId: ["z"],
    foo: 1,
  } as any);
  assert.equal(view.phone, "09");
  assert.equal(view.userId, user.id);
  assert.deepEqual(view.productId, ["p1"]);
  const [profile] = await getDb().select().from(userProfiles);
  assert.equal(profile.userId, user.id);
  assert.deepEqual(
    (await getDb().select().from(userWishlist)).map((w) => w.productId),
    ["p1"],
  );
});

test("deleteSellerAccount cascades and guards ids", async () => {
  const user = await newUser();
  await addToWishlist(user.id, "p1");
  await becomeSeller(user.id);

  await deleteSellerAccount(user.id);
  assert.equal((await getDb().select().from(userProfiles)).length, 0);
  assert.equal((await getDb().select().from(userWishlist)).length, 0);
  await assert.rejects(getSellerPublicProfile(user.id), { message: "USER_NOT_FOUND" });
  await assert.rejects(deleteSellerAccount("junk"), { message: "USER_NOT_FOUND" });
});

test("getSellerPublicProfile", async () => {
  const user = await newUser();
  assert.deepEqual(await getSellerPublicProfile(user.id), {
    id: user.id,
    name: "s",
    address: "",
    avatar: "",
  });
});

test("a seller code allows five guesses and expires", async () => {
  const user = await newUser();
  const apply = () => createSellerAccount({ userId: user.id, address: "A", phone: "P" });
  const first = await apply();
  for (let i = 0; i < 5; i++) {
    await assert.rejects(verifySeller(user.id, "000000"), { message: "INVALID_OTP" });
  }
  await assert.rejects(verifySeller(user.id, first.otp), { message: "OTP_ATTEMPTS_EXCEEDED" });

  const second = await apply();
  await getDb().update(users).set({ otpExpiresAt: new Date(Date.now() - 1000) }).where(eq(users.id, user.id));
  await assert.rejects(verifySeller(user.id, second.otp), { message: "OTP_EXPIRED" });

  const third = await apply();
  assert.ok((await verifySeller(user.id, third.otp)).tokens);
});

test("a banned account cannot apply to sell or confirm a pending application", async () => {
  const user = await newUser();
  const { otp } = await createSellerAccount({ userId: user.id, address: "A", phone: "P" });
  await getDb().update(users).set({ isActive: false }).where(eq(users.id, user.id));
  await assert.rejects(verifySeller(user.id, otp), { message: "ACCOUNT_DISABLED" });
  await assert.rejects(createSellerAccount({ userId: user.id, address: "A", phone: "P" }), {
    message: "ACCOUNT_DISABLED",
  });
  assert.equal(await getRoleName((await row(user.id)).roleId), "user");
});
