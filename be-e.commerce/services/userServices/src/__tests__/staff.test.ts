import { USER_TABLES, resetTables, setupTestDb, teardownTestDb } from "./helpers/db";
process.env.INTERNAL_SECRET = "test-secret";
process.env.MAIL_SERVICE_URL = "http://127.0.0.1:1";

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { getDb } from "../db/client";
import { RoleName, users } from "../db/schema";
import adminRoutes from "../routes/admin.routes";
import internalRoutes from "../routes/internal.routes";
import staffRoutes from "../routes/staff.routes";
import userRoutes from "../routes/userRoutes";
import { seedRoles } from "../scripts/seed.role";
import { createStaffAccount } from "../services/admin.services";
import { getRoleId, isStaffRole } from "../services/role.services";
import { staffLogin, staffRefresh } from "../services/staff.services";
import {
  SecondFactorAuth,
  loginUser,
  refreshUserToken,
  registerUser,
  resetPassword,
  setRessetPasswordToken,
  verifyResetPassword,
} from "../services/userServices";
import { JwtService } from "../utils/jwtService";

before(setupTestDb);
beforeEach(async () => {
  await resetTables(...USER_TABLES);
  await seedRoles();
});
after(teardownTestDb);

const PASSWORD = "Staff123!";
const makeStaff = (role: "hub_staff" | "shipper", email: string) =>
  createStaffAccount({ name: "Nhan Vien", email, password: PASSWORD, role });

const app = new Hono();
app.route("/api/users", userRoutes);
app.route("/api/admin", adminRoutes);
app.route("/api/staff", staffRoutes);
app.route("/internal", internalRoutes);
const S = { "x-internal-secret": "test-secret" };
const post = (path: string, body: unknown, headers: Record<string, string> = S) =>
  app.request(path, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const message = async (res: Response) => ((await res.json()) as any).message;

test("isStaffRole", () => {
  assert.deepEqual(
    ["user", "seller", "admin", "superadmin", "hub_staff", "shipper", null].filter((r) => isStaffRole(r)),
    ["hub_staff", "shipper"],
  );
});

test("staffLogin: right portal gets tokens carrying the role", async () => {
  await createStaffAccount({ name: "Kho Quan 7", email: "kho@x.vn", password: PASSWORD, role: "hub_staff" });
  const { tokens } = await staffLogin("hub_staff", " KHO@x.vn ", PASSWORD);
  assert.equal(JwtService.verifyAccessToken(tokens.accessToken).role, "hub_staff");
  await assert.rejects(staffLogin("shipper", "kho@x.vn", PASSWORD), { message: "WRONG_PORTAL" });
  await assert.rejects(staffLogin("shipper", "kho@x.vn", "wrong"), { message: "INVALID_CREDENTIALS" });
  await assert.rejects(staffLogin("shipper", "nobody@x.vn", PASSWORD), { message: "INVALID_CREDENTIALS" });
});

test("a buyer cannot sign in at a staff portal", async () => {
  await registerUser({ name: "Buyer One", email: "b@x.vn", password: PASSWORD });
  await assert.rejects(staffLogin("hub_staff", "b@x.vn", PASSWORD), { message: "WRONG_PORTAL" });
});

test("staff cannot use the buyer login, second factor or refresh", async () => {
  const s = await makeStaff("shipper", "s@x.vn");
  await assert.rejects(loginUser({ email: "s@x.vn", password: PASSWORD }), { message: "WRONG_PORTAL" });
  const otp = createHash("sha256").update("123456").digest("hex");
  await getDb().update(users).set({ otp }).where(eq(users.id, s.id));
  await assert.rejects(SecondFactorAuth(s.id, "123456"), { message: "WRONG_PORTAL" });
  const { tokens } = await staffLogin("shipper", "s@x.vn", PASSWORD);
  await assert.rejects(refreshUserToken(tokens.refreshToken), { message: "WRONG_PORTAL" });
});

test("staffRefresh: works, then stops once the account is banned", async () => {
  const s = await makeStaff("shipper", "s2@x.vn");
  const { tokens } = await staffLogin("shipper", "s2@x.vn", PASSWORD);
  const { accessToken } = await staffRefresh("shipper", tokens.refreshToken);
  assert.equal(JwtService.verifyAccessToken(accessToken).role, "shipper");
  await assert.rejects(staffRefresh("hub_staff", tokens.refreshToken), { message: "WRONG_PORTAL" });
  await getDb().update(users).set({ isActive: false }).where(eq(users.id, s.id));
  await assert.rejects(staffRefresh("shipper", tokens.refreshToken), { message: "ACCOUNT_DISABLED" });
  await assert.rejects(staffLogin("shipper", "s2@x.vn", PASSWORD), { message: "ACCOUNT_DISABLED" });
});

test("staff can still reset a forgotten password by email OTP", async () => {
  await makeStaff("hub_staff", "quen@x.vn");
  const { token, otp } = await setRessetPasswordToken("quen@x.vn");
  await verifyResetPassword(token, otp);
  await resetPassword(token, "Moi12345!");
  assert.ok((await staffLogin("hub_staff", "quen@x.vn", "Moi12345!")).tokens);
});

test("HTTP: login shape, wrong portal and unknown portal", async () => {
  await makeStaff("hub_staff", "kho@x.vn");
  const body = { email: "kho@x.vn", password: PASSWORD };
  const ok = await post("/api/staff/hub/login", body);
  assert.equal(ok.status, 200);
  const json: any = await ok.json();
  assert.deepEqual(Object.keys(json.data), ["id", "name", "email", "role"]);
  assert.equal(json.data.role, "hub_staff");
  assert.ok(json.tokens.accessToken && json.tokens.refreshToken);

  const wrong = await post("/api/staff/shipper/login", body);
  assert.equal(wrong.status, 403);
  assert.equal(await message(wrong), "WRONG_PORTAL");
  const bad = await post("/api/staff/hub/login", { ...body, password: "nope" });
  assert.equal(bad.status, 401);
  for (const portal of ["admin", "constructor", "hub_staff"]) {
    assert.equal((await post(`/api/staff/${portal}/login`, body)).status, 404, portal);
  }
  assert.equal((await post("/api/staff/hub/login", body, {})).status, 403);
  assert.equal((await post("/api/staff/hub/login", { email: 5, password: PASSWORD })).status, 400);
});

test("HTTP: refresh, change-password and logout", async () => {
  const s = await makeStaff("shipper", "s@x.vn");
  const me = { ...S, "x-user-id": s.id };
  const { tokens } = await staffLogin("shipper", "s@x.vn", PASSWORD);

  const refreshed = await post("/api/staff/shipper/refresh-token", { refreshToken: tokens.refreshToken });
  assert.equal(refreshed.status, 200);
  assert.ok(((await refreshed.json()) as any).data.accessToken);
  assert.equal((await post("/api/staff/shipper/refresh-token", {})).status, 400);
  assert.equal((await post("/api/staff/shipper/refresh-token", { refreshToken: "junk" })).status, 401);

  const change = (oldPassword: string, newPassword: unknown, headers = me) =>
    post("/api/staff/shipper/change-password", { oldPassword, newPassword }, headers);
  const wrongOld = await change("wrong", "Moi12345!");
  assert.equal(wrongOld.status, 400);
  assert.equal(await message(wrongOld), "OLD_PASSWORD_INCORRECT");
  assert.equal((await change(PASSWORD, "short")).status, 400);
  assert.equal((await change(PASSWORD, 12345678)).status, 400);
  assert.equal((await change(PASSWORD, "Moi12345!", S as any)).status, 401);
  assert.equal((await change(PASSWORD, "Moi12345!")).status, 200);
  assert.ok(await staffLogin("shipper", "s@x.vn", "Moi12345!"));

  const again = await staffLogin("shipper", "s@x.vn", "Moi12345!");
  assert.equal((await post("/api/staff/shipper/logout", {}, me)).status, 200);
  await assert.rejects(staffRefresh("shipper", again.tokens.refreshToken), { message: "INVALID_TOKEN" });
});

test("the buyer change-password refuses a staff access token but takes a confirmed reset token", async () => {
  await makeStaff("shipper", "s@x.vn");
  const { tokens } = await staffLogin("shipper", "s@x.vn", PASSWORD);
  const byJwt = await post("/api/users/change-password", {
    token: tokens.accessToken,
    oldPassword: PASSWORD,
    newPassword: "Moi12345!",
  });
  assert.equal(byJwt.status, 403);
  assert.equal(await message(byJwt), "WRONG_PORTAL");

  const reset = await setRessetPasswordToken("s@x.vn");
  await verifyResetPassword(reset.token, reset.otp);
  const byReset = await post("/api/users/change-password", { token: reset.token, newPassword: "Moi12345!" });
  assert.equal(byReset.status, 200);
});

test("GET /internal/users/:id/role", async () => {
  const s = await makeStaff("hub_staff", "kho@x.vn");
  const get = (id: string, headers: Record<string, string> = S) =>
    app.request(`/internal/users/${id}/role`, { headers });
  const ok = await get(s.id);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { success: true, data: { role: "hub_staff" } });
  assert.equal((await get(s.id, {})).status, 403);
  assert.equal((await get("not-an-id")).status, 404);
  assert.equal((await get("01a27de2-6907-7135-9a00-1513fd0419e4")).status, 404);
});

test("POST /api/admin/staff-accounts needs a staff role", async () => {
  const body = { name: "Kho Quan 7", email: "kho@x.vn", password: PASSWORD };
  const admin = { ...S, "x-user-id": "admin", "x-user-role": "admin" };
  for (const role of [undefined, "user", "admin", "constructor"]) {
    const res = await post("/api/admin/staff-accounts", { ...body, role }, admin);
    assert.equal(res.status, 400, String(role));
    assert.equal(await message(res), "Vai trò nhân sự không hợp lệ");
  }
  const ok = await post("/api/admin/staff-accounts", { ...body, role: "shipper" }, admin);
  assert.equal(ok.status, 201);
  assert.equal(((await ok.json()) as any).data.role, "shipper");
  const roleId = await getRoleId("shipper" as RoleName);
  assert.equal((await getDb().select().from(users))[0].roleId, roleId);
});
