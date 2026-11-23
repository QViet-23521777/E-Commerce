import "dotenv/config";
import mongoose from "mongoose";

// Chuyển document Payment cũ (trường MoMo nằm phẳng: partnerCode, requestId,
// transId, resultCode, ipnPayload…) sang cấu trúc `provider` + `gateway`.
//
// Chạy một lần: `npm run migrate:payment-provider`. Chạy lại an toàn — chỉ
// đụng tới document chưa có `provider`.
//
// BẮT BUỘC chạy trước khi deploy code mới lên DB có dữ liệu: index unique cũ
// `requestId_1` còn trong Mongo sẽ làm đơn mới (không còn requestId) trùng
// null từ đơn thứ hai trở đi.

const LEGACY_FIELDS = [
  "partnerCode",
  "requestId",
  "requestType",
  "redirectUrl",
  "ipnUrl",
  "extraData",
  "payUrl",
  "deeplink",
  "qrCodeUrl",
  "transId",
  "resultCode",
  "message",
  "createPayload",
  "createResponse",
  "ipnPayload",
  "walletId",
];

// Giá trị giả mà code cũ nhét vào trường required cho ví / VNPay.
const SENTINEL_URLS = new Set(["wallet", "vnpay"]);

const toProvider = (partnerCode: unknown): "momo" | "vnpay" | "wallet" => {
  if (partnerCode === "WALLET") return "wallet";
  if (partnerCode === "VNPAY") return "vnpay";
  return "momo";
};

const toStringOrNull = (value: unknown): string | null =>
  value === null || value === undefined || value === "" ? null : String(value);

const buildGateway = (doc: any, provider: string) => {
  const ipnPayload = doc.ipnPayload ?? null;

  // VNPay: lấy mã gốc dạng chuỗi ("00") từ callback, vì code cũ lưu Number.
  const resultCode =
    provider === "vnpay" && ipnPayload?.vnp_ResponseCode
      ? String(ipnPayload.vnp_ResponseCode)
      : toStringOrNull(doc.resultCode);

  let meta: Record<string, unknown> | null = null;
  if (provider === "momo") {
    meta = {
      partnerCode: doc.partnerCode ?? null,
      requestId: doc.requestId ?? null,
      requestType: doc.requestType ?? null,
      ipnUrl: doc.ipnUrl ?? null,
      extraData: doc.extraData ?? "",
    };
  } else if (provider === "vnpay" && doc.extraData) {
    meta = { extraData: doc.extraData };
  }

  return {
    payUrl: doc.payUrl ?? null,
    deeplink: doc.deeplink ?? null,
    qrCodeUrl: doc.qrCodeUrl ?? null,
    returnUrl:
      doc.redirectUrl && !SENTINEL_URLS.has(doc.redirectUrl)
        ? doc.redirectUrl
        : null,
    transactionId: toStringOrNull(doc.transId),
    resultCode,
    message: doc.message ?? null,
    createRequest: doc.createPayload ?? null,
    createResponse: doc.createResponse ?? null,
    callbackPayload: ipnPayload,
    callbackAt: ipnPayload ? (doc.paidAt ?? doc.failedAt ?? doc.updatedAt ?? null) : null,
    meta,
  };
};

const run = async () => {
  const mongoUri =
    process.env.MONGODB_URI || "mongodb://localhost:27017/payment";
  await mongoose.connect(mongoUri);
  const payments = mongoose.connection.collection("payments");

  // Drop trước khi $unset requestId — nếu không, document thứ hai bị unset
  // sẽ trùng null với document đầu tiên (E11000).
  const indexes = await payments.indexes();
  if (indexes.some((index) => index.name === "requestId_1")) {
    await payments.dropIndex("requestId_1");
    console.log("[migrate-payment-provider] dropped index requestId_1");
  }

  const cursor = payments.find({ provider: { $exists: false } });
  const counts: Record<string, number> = { momo: 0, vnpay: 0, wallet: 0 };

  for await (const doc of cursor) {
    const provider = toProvider(doc.partnerCode);
    const unset = Object.fromEntries(LEGACY_FIELDS.map((f) => [f, ""]));

    await payments.updateOne(
      { _id: doc._id },
      {
        $set: { provider, gateway: buildGateway(doc, provider) },
        $unset: unset,
      },
    );
    counts[provider] += 1;
  }

  console.log("[migrate-payment-provider] migrated", counts);

  await mongoose.disconnect();
};

run().catch(async (error) => {
  console.error("[migrate-payment-provider] failed", error);
  await mongoose.disconnect();
  process.exit(1);
});
