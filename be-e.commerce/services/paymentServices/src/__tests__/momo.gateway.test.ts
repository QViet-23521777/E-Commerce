import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createMomoPayment, PAYMENT_FAILED_MESSAGE, PaymentGatewayError } from "../services/momo.service";

// No network and no database: fetch is replaced for every test.
const request = {
  requestId: "r1",
  orderId: "o1",
  amount: 1000,
  orderInfo: "info",
  redirectUrl: "http://localhost/return",
  ipnUrl: "http://localhost/ipn",
  extraData: "",
  lang: "vi",
  requestType: "captureWallet",
  autoCapture: true,
};

const realFetch = globalThis.fetch;
const saved: Record<string, string | undefined> = {};
const ENV = { MOMO_PARTNER_CODE: "p", MOMO_ACCESS_KEY: "a", MOMO_SECRET_KEY: "s" };
let logged: unknown[][] = [];

beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  logged = [];
  mock.method(console, "error", (...args: unknown[]) => void logged.push(args));
});

afterEach(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
  for (const k of Object.keys(ENV)) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const reply = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("a network failure becomes the known payment error and the original is logged", async () => {
  globalThis.fetch = async () => {
    throw new TypeError("fetch failed: ECONNREFUSED");
  };
  await assert.rejects(createMomoPayment(request), { message: PAYMENT_FAILED_MESSAGE });
  assert.equal(PAYMENT_FAILED_MESSAGE, "Payment failed, please try again");
  assert.match(String(logged[0][1]), /ECONNREFUSED/);
  await assert.rejects(createMomoPayment(request), (e: unknown) => e instanceof PaymentGatewayError && /ECONNREFUSED/.test(e.originalMessage));
});

test("a non-2xx MoMo answer hides MoMo's wording behind the known error", async () => {
  globalThis.fetch = reply(500, { message: "Merchant temporarily suspended" });
  await assert.rejects(createMomoPayment(request), { message: PAYMENT_FAILED_MESSAGE });
  assert.match(String(logged[0][1]), /Merchant temporarily suspended/);
  await assert.rejects(createMomoPayment(request), (e: unknown) => {
    assert.ok(e instanceof PaymentGatewayError);
    assert.equal(e.originalMessage, "Merchant temporarily suspended");
    assert.equal(e.message, PAYMENT_FAILED_MESSAGE);
    return true;
  });
});

test("an unreadable MoMo body becomes the known error", async () => {
  globalThis.fetch = async () => new Response("<html>bad gateway</html>", { status: 200 });
  await assert.rejects(createMomoPayment(request), { message: PAYMENT_FAILED_MESSAGE });
});

test("a good answer is returned untouched", async () => {
  const body = { resultCode: 0, message: "Successful.", payUrl: "https://pay.example/x" };
  globalThis.fetch = reply(200, body);
  assert.deepEqual(await createMomoPayment(request), body);
  assert.equal(logged.length, 0);
});

test("our own configuration error is not replaced", async () => {
  delete process.env.MOMO_ACCESS_KEY;
  globalThis.fetch = async () => assert.fail("fetch must not be called");
  await assert.rejects(createMomoPayment(request), { message: "MOMO_ACCESS_KEY is not configured" });
});

test("a real network failure keeps the cause code in originalMessage", async () => {
  globalThis.fetch = async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  };
  await assert.rejects(createMomoPayment(request), (e: unknown) => {
    assert.ok(e instanceof PaymentGatewayError);
    assert.equal(e.originalMessage, "fetch failed (ECONNREFUSED)");
    assert.equal(e.message, PAYMENT_FAILED_MESSAGE);
    return true;
  });
});
