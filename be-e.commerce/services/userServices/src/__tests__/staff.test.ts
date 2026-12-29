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
import { convertStaffRoles } from "../scripts/convertStaffRoles";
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

test("convertStaffRoles moves buyer accounts only, and only with apply", async () => {
  const buyer = async (email: string) => {
    await registerUser({ name: "Old Staff", email, password: PASSWORD });
    const [u] = await getDb()
      .update(users)
      .set({ refreshToken: "old-session", twoFactorEnabled: true })
      .where(eq(users.email, email))
      .returning();
    return u;
  };
  const kho = await buyer("kho@x.vn");
  const ship = await buyer("ship@x.vn");
  const both = await buyer("both@x.vn");
  const bystander = await buyer("buyer@x.vn");
  const special = [];
  for (const role of ["seller", "admin", "superadmin"] as const) {
    const u = await buyer(`${role}@x.vn`);
    await getDb().update(users).set({ roleId: (await getRoleId(role))! }).where(eq(users.id, u.id));
    special.push(u.id);
  }
  const otherStaff = await makeStaff("shipper", "s3@x.vn");
  const missing = "01a25bf4-1b56-71b5-a8ae-c7e38da0d653";
  const input = {
    // Upper case and repeats are the same account; the last one is listed for the wrong role.
    hubStaff: [kho.id, kho.id.toUpperCase(), both.id, ...special, missing, "not-a-uuid", otherStaff.id],
    shippers: [ship.id, both.id],
  };
  const all = async () => getDb().select().from(users).orderBy(users.id);
  const before = await all();
  const expected = [
    { id: kho.id, email: "kho@x.vn", result: "convert" },
    { id: both.id, email: "both@x.vn", result: "both_roles" },
    { id: special[0], email: "seller@x.vn", result: "not_buyer" },
    { id: special[1], email: "admin@x.vn", result: "not_buyer" },
    { id: special[2], email: "superadmin@x.vn", result: "not_buyer" },
    { id: missing, email: null, result: "not_found" },
    { id: "not-a-uuid", email: null, result: "not_found" },
    { id: otherStaff.id, email: "s3@x.vn", result: "not_buyer" },
    { id: ship.id, email: "ship@x.vn", result: "convert" },
  ];
  assert.deepEqual(await convertStaffRoles(input, false), expected);
  assert.deepEqual(await all(), before);

  assert.deepEqual(await convertStaffRoles(input, true), expected);
  const after = new Map((await all()).map((u) => [u.id, u]));
  for (const [id, role] of [[kho.id, "hub_staff"], [ship.id, "shipper"]] as const) {
    const u = after.get(id)!;
    assert.equal(u.roleId, await getRoleId(role));
    assert.equal(u.refreshToken, null);
    assert.equal(u.twoFactorEnabled, false);
  }
  for (const u of before) {
    if (u.id !== kho.id && u.id !== ship.id) assert.deepEqual(after.get(u.id), u);
  }
  assert.ok(after.has(bystander.id));
  assert.ok((await staffLogin("hub_staff", "kho@x.vn", PASSWORD)).tokens);

  const again = await convertStaffRoles(input, true);
  assert.deepEqual(
    again.filter((r) => r.result === "already").map((r) => r.id),
    [kho.id, ship.id],
  );
  assert.equal(again.some((r) => r.result === "convert"), false);
});

test("changing a password signs out other devices only when asked to", async () => {
  const s = await makeStaff("hub_staff", "kho@x.vn");
  const me = { ...S, "x-user-id": s.id };
  const { tokens } = await staffLogin("hub_staff", "kho@x.vn", PASSWORD);
  const change = async (body: object) => {
    const res = await post("/api/staff/hub/change-password", body, me);
    assert.equal(res.status, 200);
    return (await res.json()) as any;
  };

  const kept = await change({ oldPassword: PASSWORD, newPassword: "Moi12345!" });
  assert.equal(kept.tokens, undefined);
  assert.ok(await staffRefresh("hub_staff", tokens.refreshToken));

  const out = await change({ oldPassword: "Moi12345!", newPassword: "Moi67890!", logoutOtherDevices: true });
  await assert.rejects(staffRefresh("hub_staff", tokens.refreshToken), { message: "INVALID_TOKEN" });
  // This device goes on with the pair it was given.
  assert.ok(await staffRefresh("hub_staff", out.tokens.refreshToken));
  assert.equal(JwtService.verifyAccessToken(out.tokens.accessToken).role, "hub_staff");
});

test("a buyer can sign out other devices when changing the password", async () => {
  const { tokens } = await registerUser({ name: "Buyer One", email: "b@x.vn", password: PASSWORD });
  const res = await post("/api/users/change-password", {
    token: tokens.accessToken,
    oldPassword: PASSWORD,
    newPassword: "Moi12345!",
    logoutOtherDevices: true,
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as any;
  await assert.rejects(refreshUserToken(tokens.refreshToken), { message: "INVALID_TOKEN" });
  assert.ok(await refreshUserToken(body.tokens.refreshToken));
});

test("GET /internal/shops gives active shops, id and name only", async () => {
  const add = async (name: string, role: RoleName, isActive = true) => {
    const { user } = await registerUser({ name, email: `${name.replace(/ /g, "")}@x.com`, password: "Passw0rd!x" });
    await getDb().update(users).set({ roleId: (await getRoleId(role))!, isActive }).where(eq(users.id, user.id));
    return user.id;
  };
  const id = await add("harbor market", "seller");
  await add("closed shop", "seller", false);
  await add("just a buyer", "user");

  const res = await app.request("/internal/shops", { headers: S });
  assert.deepEqual(((await res.json()) as any).data, [{ id, name: "harbor market" }]);
  assert.equal((await app.request("/internal/shops")).status, 403);
  assert.equal((await app.request("/internal/shops", { headers: { "x-internal-secret": "wrong" } })).status, 403);
});
