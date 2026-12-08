import { Context, Next } from "hono";

type CreatePaymentItemInput = {
  productId: string;
  quantity: number;
};

type CreatePaymentInput = {
  amount?: number;
  orderInfo?: string;
  redirectUrl?: string;
  extraData?: string;
  lang?: string;
  items?: CreatePaymentItemInput[];
};

// Postgres text rejects NUL, and a non-string here used to crash `.trim()` (500).
const isCleanString = (v: unknown): v is string =>
  typeof v === "string" && !v.includes("\u0000");
const SHIPPING_KEYS = ["fullName", "phone", "line1", "city", "zip"] as const;

export const validateCreateMomoPayment = async (c: Context, next: Next) => {
  const body = (await c.req.json()) as CreatePaymentInput & {
    shippingAddress?: unknown;
    shippingMethod?: unknown;
  };
  const errors: string[] = [];

  if (
    body.amount !== undefined &&
    (!Number.isSafeInteger(body.amount) || Number(body.amount) <= 0)
  ) {
    // VND has no fractions; bigint stops at MAX_SAFE_INTEGER here (B7).
    errors.push("amount must be a positive integer");
  }

  const badStrings = new Set<string>();
  for (const field of ["orderInfo", "redirectUrl", "extraData", "lang", "shippingMethod"] as const) {
    const v = (body as Record<string, unknown>)[field];
    if (v !== undefined && v !== null && !isCleanString(v)) {
      errors.push(`${field} must be a string without NUL`);
      badStrings.add(field);
    }
  }

  if (body.shippingAddress !== undefined && body.shippingAddress !== null) {
    const s = body.shippingAddress;
    if (typeof s !== "object" || Array.isArray(s)) {
      errors.push("shippingAddress must be an object");
    } else {
      for (const k of SHIPPING_KEYS) {
        const v = (s as Record<string, unknown>)[k];
        if (v !== undefined && !isCleanString(v)) {
          errors.push(`shippingAddress.${k} must be a string without NUL`);
        }
      }
      const { lat, lng } = s as Record<string, unknown>;
      const given = (v: unknown) => v !== undefined && v !== null;
      if (given(lat) !== given(lng)) {
        errors.push("shippingAddress.lat and lng must be given together");
      } else if (given(lat)) {
        const inRange = (v: unknown, max: number) =>
          typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max;
        if (!inRange(lat, 90)) errors.push("shippingAddress.lat must be a number between -90 and 90");
        if (!inRange(lng, 180)) errors.push("shippingAddress.lng must be a number between -180 and 180");
      }
    }
  }

  if (!badStrings.has("orderInfo") && body.orderInfo !== undefined && body.orderInfo.trim() === "") {
    errors.push("orderInfo must not be empty");
  }

  if (!badStrings.has("redirectUrl") && body.redirectUrl !== undefined && body.redirectUrl.trim() === "") {
    errors.push("redirectUrl must not be empty");
  }

  if (!badStrings.has("lang") && body.lang !== undefined && !["vi", "en"].includes(body.lang)) {
    errors.push("lang must be either 'vi' or 'en'");
  }

  if (body.items !== undefined) {
    if (!Array.isArray(body.items) || body.items.length === 0) {
      errors.push("items must be a non-empty array when provided");
    } else {
      body.items.forEach((item, index) => {
        if (item?.productId !== undefined && !isCleanString(item.productId)) {
          errors.push(`items[${index}].productId must be a string without NUL`);
        } else if (!item?.productId || item.productId.trim() === "") {
          errors.push(`items[${index}].productId is required`);
        }

        if (!Number.isInteger(item?.quantity) || item.quantity <= 0) {
          errors.push(`items[${index}].quantity must be a positive integer`);
        }
      });
    }
  }

  if (body.amount === undefined && (!body.items || body.items.length === 0)) {
    errors.push("Either amount or items is required");
  }

  if (errors.length > 0) {
    return c.json({ success: false, errors }, 400);
  }

  c.set("validatedBody", body);
  await next();
};

export const validateRedeemPoints = async (c: Context, next: Next) => {
  const body = await c.req.json().catch(() => ({}));
  const errors: string[] = [];

  if (body.points === undefined) {
    errors.push("points is required");
  } else if (
    !Number.isInteger(body.points) ||
    Number(body.points) <= 0 ||
    // points is an `integer` column.
    Number(body.points) > 2147483647
  ) {
    errors.push("points must be a positive integer");
  }

  if (errors.length > 0) {
    return c.json({ success: false, errors }, 400);
  }

  c.set("validatedBody", body);
  await next();
};

export const validateCreditWallet = async (c: Context, next: Next) => {
  const body = await c.req.json().catch(() => ({}));
  const errors: string[] = [];

  if (body.amount === undefined) {
    errors.push("amount is required");
  } else if (!Number.isSafeInteger(body.amount) || Number(body.amount) <= 0) {
    // VND has no fractions; bigint stops at MAX_SAFE_INTEGER here (B7).
    errors.push("amount must be a positive integer");
  }

  if (errors.length > 0) {
    return c.json({ success: false, errors }, 400);
  }

  c.set("validatedBody", body);
  await next();
};
