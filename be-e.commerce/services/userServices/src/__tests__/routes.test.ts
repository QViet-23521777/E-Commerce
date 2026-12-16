import { USER_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
// Before the routes import: internalAuth reads the secret per request, but the
// mail client reads its URL at import — point it at a closed port so no mail is sent.
process.env.INTERNAL_SECRET = "test-secret";
process.env.MAIL_SERVICE_URL = "http://127.0.0.1:1";

import { after, before, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { roles, users } from "../db/schema";
import actionPermission from "../routes/action.permission.routes";
import adminRoutes from "../routes/admin.routes";
import sellerRoutes from "../routes/seller.routes";
import userRoutes from "../routes/userRoutes";
import { seedRoles } from "../scripts/seed.role";
import { seedPermissions } from "../scripts/seed.user_permision";
import { createSellerAccount, verifySeller } from "../services/seller.services";
import { setRessetPasswordToken } from "../services/userServices";
import { mailClient } from "../utils/mailClient";

before(setupTestDb);
beforeEach(async () => {
  await resetTables(...USER_TABLES);
  await seedRoles();
  await seedPermissions();
});
after(teardownTestDb);

const app = new Hono();
app.route("/api/users", userRoutes);
app.route("/api/admin", adminRoutes);
app.route("/api/sellers", sellerRoutes);
app.route("/api/permissions", actionPermission);

const S = { "x-internal-secret": "test-secret" };
const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: "POST",
  headers: { ...headers, "content-type": "application/json" },
  body: JSON.stringify(body),
});
const register = (email: unknown) =>
  app.request("/api/users/register", json({ name: "Route User", email, password: "Passw0rd!x" }, S));

test("register → login → profile keeps the response shape", async () => {
  const reg = await register("Route.User@Example.com");
  assert.equal(reg.status, 201);
  const regBody: any = await reg.json();
  assert.deepEqual(Object.keys(regBody), ["success", "message", "data", "tokens"]);
  assert.deepEqual(Object.keys(regBody.data), ["id", "name", "email", "createdAt", "updatedAt"]);
  assert.equal(regBody.data.email, "route.user@example.com");

  // Turn 2FA off so login returns the account directly.
  await getDb().update(users).set({ twoFactorEnabled: false }).where(eq(users.id, regBody.data.id));
  const login = await app.request(
    "/api/users/login",
    json({ email: "ROUTE.USER@example.com", password: "Passw0rd!x" }, S),
  );
  assert.equal(login.status, 200);
  const loginBody: any = await login.json();
  assert.deepEqual(Object.keys(loginBody.data), ["id", "name", "email", "twoFactorEnabled", "createdAt", "updatedAt"]);

  const profile = await app.request("/api/users/profile", { headers: { ...S, "x-user-id": regBody.data.id } });
  assert.equal(profile.status, 200);
  const profileBody: any = await profile.json();
  assert.deepEqual(Object.keys(profileBody.data), ["id", "name", "email", "twoFactorEnabled", "createdAt", "updatedAt"]);
});

// Both ways to delete an account: [method path, headers] for a user id.
const DELETIONS: [string, (id: string) => [string, Record<string, string>]][] = [
  ["buyer", (id) => ["/api/users/profile", { ...S, "x-user-id": id }]],
  ["seller", (id) => [`/api/sellers/${id}`, { ...S, "x-user-id": id }]],
];
for (const [kind, request] of DELETIONS) {
  test(`deleting a ${kind} account erases its browsing history first`, async () => {
    const { data }: any = await (await register(`${kind}.del@example.com`)).json();
    const exists = async () => (await getDb().select().from(users).where(eq(users.id, data.id))).length === 1;
    const [path, headers] = request(data.id);
    const realFetch = globalThis.fetch;
    const calls: string[] = [];
    let answer = 500;
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      const secret = new Headers(init?.headers).get("x-internal-secret");
      calls.push(`${init?.method} ${new URL(String(url)).pathname} ${secret} account:${await exists()}`);
      return Response.json({}, { status: answer });
    }) as typeof fetch;
    try {
      // History that could not be erased keeps the account, so the user can retry.
      const failed = await app.request(path, { method: "DELETE", headers });
      assert.equal(failed.status, 503);
      assert.equal(((await failed.json()) as any).message, "HISTORY_NOT_ERASED");
      assert.equal(await exists(), true);

      answer = 200;
      assert.equal((await app.request(path, { method: "DELETE", headers })).status, 200);
      assert.equal(await exists(), false);
      const call = `DELETE /internal/users/${data.id} test-secret account:true`;
      assert.deepEqual(calls, [call, call]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
}

test("POST /permissions/check answers 200 or 403", async () => {
  const { data }: any = await (await register("perm@example.com")).json();
  const denied = await app.request("/api/permissions/check", json({ userId: data.id, action: "product:create" }));
  assert.equal(denied.status, 403);
  assert.equal(((await denied.json()) as any).message, "Permission denied");

  const { otp } = await createSellerAccount({ userId: data.id, address: "A", phone: "P" });
  await verifySeller(data.id, otp);
  const granted = await app.request("/api/permissions/check", json({ userId: data.id, action: "product:create" }));
  assert.equal(granted.status, 200);
});

test("GET /users/profile/not-an-id answers 404", async () => {
  const res = await app.request("/api/users/profile/not-an-id", { headers: { ...S, "x-user-id": "x" } });
  assert.equal(res.status, 404);
  assert.equal(((await res.json()) as any).message, "USER_NOT_FOUND");
});

test("GET /sellers/:id keeps _id and drops __v", async () => {
  const { data }: any = await (await register("seller@example.com")).json();
  const { otp } = await createSellerAccount({ userId: data.id, address: "A", phone: "P" });
  await verifySeller(data.id, otp);

  const res = await app.request(`/api/sellers/${data.id}`);
  assert.equal(res.status, 200);
  const body: any = await res.json();
  assert.ok("_id" in body.data);
  assert.ok(!("__v" in body.data));
});

test("register rejects NUL and non-string email", async () => {
  for (const email of ["a\u0000@b.co", 5]) {
    const res = await register(email);
    assert.equal(res.status, 400, `email ${JSON.stringify(email)}`);
  }
});

test("login with a non-string email is rejected", async () => {
  const res = await app.request("/api/users/login", json({ email: 5, password: "Passw0rd!x" }, S));
  assert.ok(res.status === 400 || res.status === 401, String(res.status));
});

test("login sends tokens only when 2FA is off", async () => {
  const { data }: any = await (await register("tokens@example.com")).json();
  const login = () =>
    app.request("/api/users/login", json({ email: "tokens@example.com", password: "Passw0rd!x" }, S));

  const on = await login();
  assert.equal(on.status, 200);
  const onBody: any = await on.json();
  assert.equal(onBody.data.twoFactorEnabled, true);
  assert.ok(!("tokens" in onBody));

  await getDb().update(users).set({ twoFactorEnabled: false }).where(eq(users.id, data.id));
  const offBody: any = await (await login()).json();
  assert.ok(offBody.tokens.accessToken);
  assert.ok(offBody.tokens.refreshToken);
});

test("change-password answers 400 OTP_REQUIRED before the reset OTP is confirmed", async () => {
  await register("reset@example.com");
  const { token } = await setRessetPasswordToken("reset@example.com");
  const res = await app.request("/api/users/change-password", json({ token, newPassword: "N3wPass!x" }, S));
  assert.equal(res.status, 400);
  assert.equal(((await res.json()) as any).message, "OTP_REQUIRED");
});

test("an admin at the buyer login gets 403 ADMIN_ACCOUNT", async () => {
  const { data }: any = await (await register("boss@example.com")).json();
  const [admin] = await getDb().select().from(roles).where(eq(roles.name, "admin"));
  await getDb().update(users).set({ roleId: admin.id }).where(eq(users.id, data.id));
  const res = await app.request("/api/users/login", json({ email: "boss@example.com", password: "Passw0rd!x" }, S));
  assert.equal(res.status, 403);
  assert.equal(((await res.json()) as any).message, "ADMIN_ACCOUNT");
});

test("applying to sell survives a mail service that is down", async () => {
  const stray: unknown[] = [];
  const onStray = (e: unknown) => stray.push(e);
  process.on("unhandledRejection", onStray);
  const send = mock.method(mailClient, "sendSellerAccountVerificationEmail", async () => {
    throw new Error("mail is down");
  });
  try {
    const { data }: any = await (await register("new.shop@x.com")).json();
    const res = await app.request("/api/sellers/create", json({ userId: data.id, address: "A", phone: "P" }));
    assert.equal(res.status, 200);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(send.mock.callCount(), 1);
    // In production an unhandled rejection ends the process for everyone.
    assert.deepEqual(stray, []);
  } finally {
    send.mock.restore();
    process.off("unhandledRejection", onStray);
  }
});
