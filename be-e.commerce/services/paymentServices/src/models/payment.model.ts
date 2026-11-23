import mongoose, { Document, Schema } from "mongoose";

export interface IPaymentItem {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  sellerId?: string;
  image?: string;
  catalogProductId?: string;
}

export type FulfillmentStatus =
  | "to_confirm"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled";

export interface IShippingAddress {
  fullName?: string;
  phone?: string;
  line1?: string;
  city?: string;
  zip?: string;
}

export type PaymentProvider = "momo" | "vnpay" | "wallet";

// Dữ liệu riêng của cổng thanh toán. Trường chung dùng được cho mọi cổng;
// trường chỉ một cổng có (MoMo: partnerCode, requestId, requestType, ipnUrl,
// extraData) nằm trong `meta`. Ví nội bộ không có cổng nên các trường để null.
export interface IPaymentGateway {
  payUrl?: string | null;
  deeplink?: string | null;
  qrCodeUrl?: string | null;
  returnUrl?: string | null;
  // Mã giao dịch / mã kết quả lưu dạng chuỗi: VNPay trả "00", MoMo trả số.
  transactionId?: string | null;
  resultCode?: string | null;
  message?: string | null;
  createRequest?: Record<string, unknown> | null;
  createResponse?: Record<string, unknown> | null;
  // Callback (IPN/return) đầu tiên được xử lý. Đặt nguyên tử từ null để chỉ
  // một callback được trừ kho.
  callbackPayload?: Record<string, unknown> | null;
  callbackAt?: Date | null;
  meta?: Record<string, unknown> | null;
}

export interface IPayment extends Document {
  userId: string;
  provider: PaymentProvider;
  orderId: string;
  amount: number;
  currency: string;
  orderInfo: string;
  status: "pending" | "paid" | "failed";
  fulfillmentStatus: FulfillmentStatus;
  shippingAddress?: IShippingAddress;
  shippingMethod?: string;
  trackingNo?: string | null;
  cancelledAt?: Date | null;
  refundedAt?: Date | null;
  items: IPaymentItem[];
  gateway: IPaymentGateway;
  paidAt?: Date | null;
  failedAt?: Date | null;
  // Loyalty points already credited for this order. Guards against a re-fired
  // gateway callback double-awarding points for the same paid order.
  pointsAwarded: number;
  createdAt: Date;
  updatedAt: Date;
}

const PaymentItemSchema = new Schema<IPaymentItem>(
  {
    productId: { type: String, required: true },
    name: { type: String, required: true },
    quantity: { type: Number, required: true },
    unitPrice: { type: Number, required: true },
    totalPrice: { type: Number, required: true },
    sellerId: { type: String, default: null },
    image: { type: String, default: null },
    catalogProductId: { type: String, default: null },
  },
  { _id: false },
);

const ShippingAddressSchema = new Schema<IShippingAddress>(
  {
    fullName: { type: String, default: "" },
    phone: { type: String, default: "" },
    line1: { type: String, default: "" },
    city: { type: String, default: "" },
    zip: { type: String, default: "" },
  },
  { _id: false },
);

const PaymentGatewaySchema = new Schema<IPaymentGateway>(
  {
    payUrl: { type: String, default: null },
    deeplink: { type: String, default: null },
    qrCodeUrl: { type: String, default: null },
    returnUrl: { type: String, default: null },
    transactionId: { type: String, default: null },
    resultCode: { type: String, default: null },
    message: { type: String, default: null },
    createRequest: { type: Schema.Types.Mixed, default: null },
    createResponse: { type: Schema.Types.Mixed, default: null },
    callbackPayload: { type: Schema.Types.Mixed, default: null },
    callbackAt: { type: Date, default: null },
    meta: { type: Schema.Types.Mixed, default: null },
  },
  { _id: false },
);

const PaymentSchema = new Schema<IPayment>(
  {
    userId: { type: String, required: true, index: true },
    provider: {
      type: String,
      enum: ["momo", "vnpay", "wallet"],
      required: true,
      index: true,
    },
    orderId: { type: String, required: true, unique: true, index: true },
    amount: { type: Number, required: true },
    currency: { type: String, required: true, default: "VND" },
    orderInfo: { type: String, required: true },
    status: {
      type: String,
      enum: ["pending", "paid", "failed"],
      default: "pending",
      index: true,
    },
    fulfillmentStatus: {
      type: String,
      enum: ["to_confirm", "processing", "shipped", "delivered", "cancelled"],
      default: "to_confirm",
      index: true,
    },
    shippingAddress: { type: ShippingAddressSchema, default: null },
    shippingMethod: { type: String, default: null },
    trackingNo: { type: String, default: null },
    cancelledAt: { type: Date, default: null },
    refundedAt: { type: Date, default: null },
    items: { type: [PaymentItemSchema], default: [] },
    gateway: { type: PaymentGatewaySchema, default: () => ({}) },
    paidAt: { type: Date, default: null },
    failedAt: { type: Date, default: null },
    pointsAwarded: { type: Number, default: 0 },
  },
  {
    timestamps: true,
  },
);

PaymentSchema.index({ userId: 1, createdAt: -1 });
PaymentSchema.index({ "items.sellerId": 1, createdAt: -1 });

export const PaymentModel =
  mongoose.models.Payment ||
  mongoose.model<IPayment>("Payment", PaymentSchema);
