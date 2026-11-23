import crypto from "crypto";

// VNPay Payment Gateway v2.1.0 — build a signed redirect URL and verify the
// signed query string VNPay sends back (IPN and return URL use the same format).

export const VNPAY_PARTNER_CODE = "VNPAY";

type VnpayCreateRequest = {
  orderId: string;
  amount: number; // VND
  orderInfo: string;
  returnUrl: string;
  ipAddr: string;
  locale?: string;
};

const readRequiredEnv = (key: string): string => {
  const value = process.env[key];
  if (!value) {
    throw new Error(`${key} is not configured`);
  }

  return value;
};

// VNPay signs the query string exactly as its reference implementation encodes
// it: keys sorted ascending, values URI-encoded with spaces as "+".
const encode = (value: string): string =>
  encodeURIComponent(value).replace(/%20/g, "+");

const buildQuery = (params: Record<string, string>): string =>
  Object.keys(params)
    .sort()
    .map((key) => `${encode(key)}=${encode(params[key])}`)
    .join("&");

const sign = (query: string): string =>
  crypto
    .createHmac("sha512", readRequiredEnv("VNPAY_HASH_SECRET"))
    .update(Buffer.from(query, "utf-8"))
    .digest("hex");

// yyyyMMddHHmmss in GMT+7, the timezone VNPay expects.
const formatVnDate = (date: Date): string => {
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${vn.getUTCFullYear()}${pad(vn.getUTCMonth() + 1)}${pad(vn.getUTCDate())}` +
    `${pad(vn.getUTCHours())}${pad(vn.getUTCMinutes())}${pad(vn.getUTCSeconds())}`
  );
};

// vnp_OrderInfo must be plain ASCII without Vietnamese diacritics.
const toAsciiOrderInfo = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^a-zA-Z0-9 .,:_-]/g, "")
    .slice(0, 255);

export const createVnpayPaymentUrl = (payload: VnpayCreateRequest) => {
  const tmnCode = readRequiredEnv("VNPAY_TMN_CODE");
  const payUrl =
    process.env.VNPAY_URL ||
    "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html";
  const expireMinutes = Number(process.env.VNPAY_EXPIRE_MINUTES || 15);
  const now = new Date();

  const params: Record<string, string> = {
    vnp_Version: "2.1.0",
    vnp_Command: "pay",
    vnp_TmnCode: tmnCode,
    vnp_Locale: payload.locale === "en" ? "en" : "vn",
    vnp_CurrCode: "VND",
    vnp_TxnRef: payload.orderId,
    vnp_OrderInfo: toAsciiOrderInfo(payload.orderInfo) || payload.orderId,
    vnp_OrderType: "other",
    // VNPay amounts are in the smallest unit: VND x 100.
    vnp_Amount: String(Math.round(payload.amount * 100)),
    vnp_ReturnUrl: payload.returnUrl,
    vnp_IpAddr: payload.ipAddr,
    vnp_CreateDate: formatVnDate(now),
    vnp_ExpireDate: formatVnDate(
      new Date(now.getTime() + expireMinutes * 60 * 1000),
    ),
  };

  const query = buildQuery(params);
  const secureHash = sign(query);

  return {
    params,
    payUrl: `${payUrl}?${query}&vnp_SecureHash=${secureHash}`,
  };
};

export const verifyVnpaySignature = (
  query: Record<string, string>,
): boolean => {
  const received = query.vnp_SecureHash;
  if (!received) return false;

  const params: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) {
    if (!key.startsWith("vnp_")) continue;
    if (key === "vnp_SecureHash" || key === "vnp_SecureHashType") continue;
    params[key] = value;
  }

  const expected = Buffer.from(sign(buildQuery(params)), "utf8");
  const actual = Buffer.from(received.toLowerCase(), "utf8");
  return (
    expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
  );
};
