import { randomInt } from "crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { promotionProducts, promotionRedemptions, promotions } from "../db/schema";
import { isUniqueViolation, isUuid, rethrowDb as rethrowDbShared } from "../db/pgErrors";
import { isStorableText } from "../utils/text";

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
// Either the pool or a transaction handle.
type Conn = Db | Tx;
type PromotionRow = typeof promotions.$inferSelect;
export type PromotionRecord = PromotionRow & { productIds: string[] };

// VND amount: non-negative integer that fits a bigint column (B7).
const money = (v: unknown) =>
  Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.round(Number(v) || 0)));
// Postgres integer column; the validator only guarantees a positive integer.
const int4 = (v: number | null | undefined) =>
  v == null ? null : Math.min(v, 2147483647);
const maybeMoney = (v: number | null | undefined) => (v == null ? null : money(v));

/**
 * Map database errors to the messages the controller understands, and never
 * let Drizzle's "Failed query: <sql> params: …" text reach the client.
 */
const rethrowDb = (err: unknown): never => {
  if (isUniqueViolation(err)) {
    throw new Error("duplicate key: promotion code already exists");
  }
  // Shared mapping: SQL/params stripped, connection loss → "Database unavailable" (T3).
  return rethrowDbShared(err);
};

// Validity is judged on the DB clock, the same clock /active uses (P1: the
// app clock and the DB clock could disagree near a start/end boundary).
const dbNow = async (db: Conn): Promise<Date> => {
  const res = await db.execute(sql`select now() as now`);
  return new Date((res.rows[0] as { now: Date | string }).now);
};

/** Wrap a service function so every DB error goes through rethrowDb. */
const guardDb =
  <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R> => {
    try {
      return await fn(...args);
    } catch (err) {
      return rethrowDb(err);
    }
  };

/** Attach productIds (in the order sent) to every row with ONE query. */
const withProductIds = async (
  rows: PromotionRow[],
  db: Conn = getDb(),
): Promise<PromotionRecord[]> => {
  if (rows.length === 0) return [];
  const links = await db
    .select()
    .from(promotionProducts)
    .where(inArray(promotionProducts.promotionId, rows.map((r) => r.id)))
    .orderBy(asc(promotionProducts.position));
  const byId = new Map<string, string[]>();
  for (const l of links) {
    const list = byId.get(l.promotionId) ?? [];
    list.push(l.productId);
    byId.set(l.promotionId, list);
  }
  return rows.map((r) => ({ ...r, productIds: byId.get(r.id) ?? [] }));
};

/** Insert product links (deduped, first occurrence wins). values([]) throws, so skip empty. */
const insertProductIds = async (tx: Conn, promotionId: string, ids: string[]) => {
  const unique = [...new Set(ids)];
  if (unique.length > 0) {
    await tx
      .insert(promotionProducts)
      .values(unique.map((productId, position) => ({ promotionId, productId, position })));
  }
  return unique;
};

const replaceProductIds = async (tx: Conn, promotionId: string, ids: string[]) => {
  await tx.delete(promotionProducts).where(eq(promotionProducts.promotionId, promotionId));
  return insertProductIds(tx, promotionId, ids);
};

/** The promotion with its productIds, or null. Callers check isUuid(id) first. */
const findRecord = async (id: string, db: Conn = getDb()) => {
  const [row] = await db.select().from(promotions).where(eq(promotions.id, id)).limit(1);
  if (!row) return null;
  return (await withProductIds([row], db))[0];
};

export type CreatePromotionInput = {
  code: string;
  title: string;
  description?: string;
  discountType: "percentage" | "fixed";
  discountValue: number;
  minOrderAmount?: number;
  maxDiscountAmount?: number | null;
  startDate: string;
  endDate: string;
  active?: boolean;
  usageLimit?: number | null;
  usageLimitPerUser?: number | null;
  productIds?: string[];
  sellerId?: string | null;
};

export type UpdatePromotionInput = Partial<CreatePromotionInput>;

export type PromotionCartItemInput = {
  productId: string;
  quantity: number;
  unitPrice: number;
};

export type ValidatePromotionInput = {
  code: string;
  items: PromotionCartItemInput[];
};

const normalizeCode = (code: string) => code.trim().toUpperCase();

const normalizePromotion = (promotion: PromotionRecord) => ({
  id: promotion.id,
  code: promotion.code,
  title: promotion.title,
  description: promotion.description,
  discountType: promotion.discountType,
  discountValue: promotion.discountValue,
  minOrderAmount: promotion.minOrderAmount,
  maxDiscountAmount: promotion.maxDiscountAmount,
  startDate: promotion.startDate,
  endDate: promotion.endDate,
  active: promotion.active,
  usageLimit: promotion.usageLimit,
  usedCount: promotion.usedCount,
  usageLimitPerUser: promotion.usageLimitPerUser,
  productIds: promotion.productIds,
  sellerId: promotion.sellerId ?? null,
  createdAt: promotion.createdAt,
  updatedAt: promotion.updatedAt,
});

// was promotion.redemptions.find(r => r.userId === userId)?.count
const getUserRedemptionCount = async (db: Conn, promotionId: string, userId: string) => {
  const [row] = await db
    .select({ count: promotionRedemptions.count })
    .from(promotionRedemptions)
    .where(
      and(
        eq(promotionRedemptions.promotionId, promotionId),
        eq(promotionRedemptions.userId, userId),
      ),
    )
    .limit(1);
  return row?.count ?? 0;
};

const getEligibleSubtotal = (
  promotion: PromotionRecord,
  items: PromotionCartItemInput[],
) => {
  const allowedProducts = new Set(promotion.productIds);
  const eligibleItems =
    promotion.productIds.length === 0
      ? items
      : items.filter((item) => allowedProducts.has(item.productId));

  return eligibleItems.reduce(
    (sum, item) => sum + item.unitPrice * item.quantity,
    0,
  );
};

const getOrderSubtotal = (items: PromotionCartItemInput[]) =>
  items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);

const calculateDiscount = (promotion: PromotionRecord, eligibleSubtotal: number) => {
  if (eligibleSubtotal <= 0) return 0;

  const rawDiscount =
    promotion.discountType === "percentage"
      ? (eligibleSubtotal * promotion.discountValue) / 100
      : promotion.discountValue;

  const cappedDiscount =
    promotion.maxDiscountAmount !== null &&
    promotion.maxDiscountAmount !== undefined
      ? Math.min(rawDiscount, promotion.maxDiscountAmount)
      : rawDiscount;

  return Math.min(Math.round(cappedDiscount), eligibleSubtotal);
};

export const ensurePromotionUsable = (
  promotion: PromotionRecord,
  items: PromotionCartItemInput[],
  // How many times the caller already redeemed this code.
  userRedemptionCount: number,
  // The database clock (dbNow), not the app clock.
  now: Date,
) => {
  const orderSubtotal = getOrderSubtotal(items);
  const eligibleSubtotal = getEligibleSubtotal(promotion, items);

  if (!promotion.active) {
    throw new Error("Promotion is inactive");
  }
  if (promotion.startDate > now) {
    throw new Error("Promotion has not started");
  }
  if (promotion.endDate < now) {
    throw new Error("Promotion has expired");
  }
  if (orderSubtotal < promotion.minOrderAmount) {
    throw new Error(
      `Order subtotal must be at least ${promotion.minOrderAmount}`,
    );
  }
  if (eligibleSubtotal <= 0) {
    throw new Error("Promotion is not applicable to these items");
  }
  if (
    promotion.usageLimit !== null &&
    promotion.usageLimit !== undefined &&
    promotion.usedCount >= promotion.usageLimit
  ) {
    throw new Error("Promotion usage limit reached");
  }
  if (
    promotion.usageLimitPerUser !== null &&
    promotion.usageLimitPerUser !== undefined &&
    userRedemptionCount >= promotion.usageLimitPerUser
  ) {
    throw new Error("Promotion usage limit reached for this user");
  }

  const discountAmount = calculateDiscount(promotion, eligibleSubtotal);

  return {
    orderSubtotal,
    eligibleSubtotal,
    discountAmount,
    finalAmount: Math.max(orderSubtotal - discountAmount, 0),
  };
};

const LIVE_MANAGED = "Voucher live do phiên live quản lý";
const LIVE_WINDOW = sql`interval '6 hours'`;
const CODE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const liveCode = () =>
  "LIVE" + Array.from({ length: 6 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join("");

export type LiveVoucherInput = {
  sessionId: string;
  sellerId: string;
  active: boolean;
  discountType: "percentage" | "fixed";
  discountValue: number;
  minOrderAmount?: number;
  maxDiscountAmount?: number | null;
  usageLimit?: number | null;
  code?: string;
};

/**
 * One current voucher per live session. Replacing switches the earlier ones off but keeps their rows, so their
 * redemptions stay; the current one is the newest row (see currentLiveVoucher). Re-using an earlier code of the
 * same session updates that row with the new terms and makes it current again. Window = now .. now + 6 h.
 */
export const createLiveVoucher = async (input: LiveVoucherInput) => {
  const generated = typeof input.code !== "string" || input.code.trim() === "";
  const insertOnce = () =>
    getDb().transaction(async (tx) => {
      await tx
        .update(promotions)
        .set({ active: false, updatedAt: sql`now()` })
        .where(eq(promotions.liveSessionId, input.sessionId));
      const code = generated ? liveCode() : normalizeCode(input.code!);
      const terms = {
        discountType: input.discountType,
        discountValue: input.discountValue,
        minOrderAmount: money(input.minOrderAmount ?? 0),
        maxDiscountAmount: maybeMoney(input.maxDiscountAmount),
        startDate: sql`now()`,
        endDate: sql`now() + ${LIVE_WINDOW}`,
        active: input.active,
        usageLimit: int4(input.usageLimit),
      };
      if (!generated) {
        const [reused] = await tx
          .update(promotions)
          // created_at moves forward so the reused row is the session's newest, i.e. current
          .set({ ...terms, createdAt: sql`clock_timestamp()`, updatedAt: sql`now()` })
          .where(and(eq(promotions.code, code), eq(promotions.liveSessionId, input.sessionId)))
          .returning();
        if (reused) return normalizePromotion({ ...reused, productIds: [] });
      }
      const [row] = await tx
        .insert(promotions)
        .values({
          ...terms,
          code,
          title: "Voucher live",
          description: "",
          sellerId: input.sellerId,
          liveSessionId: input.sessionId,
          createdAt: sql`clock_timestamp()`,
        })
        .returning();
      return normalizePromotion({ ...row, productIds: [] });
    });
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        return await insertOnce();
      } catch (err) {
        // A generated code can collide; a caller-chosen one is reported as a duplicate.
        if (!(generated && attempt < 4 && isUniqueViolation(err))) throw err;
      }
    }
  } catch (err) {
    return rethrowDb(err);
  }
};

/** The session's current voucher: its newest row. Earlier rows were replaced and stay off. */
const currentLiveVoucher = (sessionId: string) =>
  sql`(select ${promotions.id} from ${promotions} where ${promotions.liveSessionId} = ${sessionId}
       order by ${promotions.createdAt} desc, ${promotions.id} desc limit 1)`;

/**
 * Turns the session voucher on or off. Activating restarts the 6 h window and only ever touches the current
 * voucher; deactivating switches every voucher of the session off. A session without a voucher is a no-op.
 */
export const setLiveVoucherActive = guardDb(async (sessionId: string, active: boolean) => {
  const window = active ? { startDate: sql`now()`, endDate: sql`now() + ${LIVE_WINDOW}` } : {};
  const rows = await getDb()
    .update(promotions)
    .set({ active, ...window, updatedAt: sql`now()` })
    .where(
      active
        ? and(eq(promotions.liveSessionId, sessionId), sql`${promotions.id} = ${currentLiveVoucher(sessionId)}`)
        : eq(promotions.liveSessionId, sessionId),
    )
    .returning({ id: promotions.id });
  return { updated: rows.length };
});

export const createPromotion = async (payload: CreatePromotionInput) => {
  try {
    // was PromotionModel.create({...}) — row + product links in one transaction.
    return await getDb().transaction(async (tx) => {
      const [row] = await tx
        .insert(promotions)
        .values({
          code: normalizeCode(payload.code),
          title: payload.title.trim(),
          description: payload.description?.trim() || "",
          discountType: payload.discountType,
          discountValue: payload.discountValue,
          minOrderAmount: money(payload.minOrderAmount ?? 0),
          maxDiscountAmount: maybeMoney(payload.maxDiscountAmount),
          startDate: new Date(payload.startDate),
          endDate: new Date(payload.endDate),
          active: payload.active ?? true,
          usageLimit: int4(payload.usageLimit),
          usageLimitPerUser: int4(payload.usageLimitPerUser),
          sellerId: payload.sellerId ?? null,
        })
        .returning();
      const productIds = await insertProductIds(tx, row.id, payload.productIds ?? []);
      return normalizePromotion({ ...row, productIds });
    });
  } catch (err) {
    return rethrowDb(err);
  }
};

export const listPromotions = guardDb(async (query: {
  active?: boolean;
  limit?: number;
  page?: number;
  // When set, only return promotions owned by this seller (shop voucher view).
  sellerId?: string;
  // Live-session vouchers are hidden unless the caller is the owner or an admin.
  includeLive?: boolean;
}) => {
  // Whole numbers only; page capped so the OFFSET can't overflow bigint.
  const limit = Math.min(Math.max(Math.trunc(query.limit ?? 20) || 1, 1), 100);
  const page = Math.min(Math.max(Math.trunc(query.page ?? 1) || 1, 1), 1e9);
  const where = and(
    query.active !== undefined ? eq(promotions.active, query.active) : undefined,
    query.sellerId !== undefined ? eq(promotions.sellerId, query.sellerId) : undefined,
    query.includeLive ? undefined : isNull(promotions.liveSessionId),
  );

  // was find().sort().skip().limit() + countDocuments()
  const [rows, [{ total }]] = await Promise.all([
    getDb()
      .select()
      .from(promotions)
      .where(where)
      .orderBy(desc(promotions.createdAt), desc(promotions.id))
      .limit(limit)
      .offset((page - 1) * limit),
    getDb()
      .select({ total: sql<number>`count(*)::int` })
      .from(promotions)
      .where(where),
  ]);
  const items = await withProductIds(rows);

  return {
    items: items.map(normalizePromotion),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
});

export const listActivePromotions = guardDb(async () => {
  // $expr usedCount < usageLimit → or(isNull, lt); DB clock for the window.
  const rows = await getDb()
    .select()
    .from(promotions)
    .where(
      and(
        eq(promotions.active, true),
        isNull(promotions.liveSessionId),
        lte(promotions.startDate, sql`now()`),
        gte(promotions.endDate, sql`now()`),
        or(isNull(promotions.usageLimit), lt(promotions.usedCount, promotions.usageLimit)),
      ),
    )
    .orderBy(asc(promotions.endDate), asc(promotions.id));

  return (await withProductIds(rows)).map(normalizePromotion);
});

export const getPromotionById = guardDb(async (promotionId: string) => {
  // A non-uuid id (old ObjectId, junk) can't exist → not found, not a 22P02 error.
  if (!isUuid(promotionId)) throw new Error("Promotion not found");
  const promotion = await findRecord(promotionId);
  if (!promotion) throw new Error("Promotion not found");

  return normalizePromotion(promotion);
});

export const getPromotionByCode = async (code: string) => {
  try {
    // Such a code can never be stored; querying it would make Postgres throw (T2).
    if (!isStorableText(code)) throw new Error("Promotion not found");
    const [row] = await getDb()
      .select()
      .from(promotions)
      .where(eq(promotions.code, normalizeCode(code)))
      .limit(1);
    if (!row) throw new Error("Promotion not found");

    return normalizePromotion((await withProductIds([row]))[0]);
  } catch (err) {
    return rethrowDb(err);
  }
};

export const updatePromotion = async (
  promotionId: string,
  payload: UpdatePromotionInput,
  // When provided (seller context), the promotion must be owned by this seller.
  requesterSellerId?: string,
) => {
  if (!isUuid(promotionId)) throw new Error("Promotion not found");

  try {
    // was findById + findByIdAndUpdate(id, {...payload}) — now one transaction
    // with the row locked, and only whitelisted fields can be written (the old
    // spread let a PATCH reset usedCount / redemptions).
    return await getDb().transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(promotions)
        .where(eq(promotions.id, promotionId))
        .for("update");
      if (!existing) throw new Error("Promotion not found");
      if (requesterSellerId !== undefined && existing.sellerId !== requesterSellerId) {
        // Don't leak existence of promotions the seller doesn't own.
        throw new Error("Promotion not found");
      }
      if (
        existing.liveSessionId !== null &&
        (payload.active != null || payload.startDate != null || payload.endDate != null)
      ) {
        throw new Error(LIVE_MANAGED);
      }

      // `null` on a required field counts as "not sent".
      const nextDiscountType = payload.discountType ?? existing.discountType;
      const nextDiscountValue = payload.discountValue ?? existing.discountValue;
      const nextStartDate =
        payload.startDate != null ? new Date(payload.startDate) : existing.startDate;
      const nextEndDate =
        payload.endDate != null ? new Date(payload.endDate) : existing.endDate;

      if (nextDiscountType === "percentage" && nextDiscountValue > 100) {
        throw new Error("percentage discountValue cannot exceed 100");
      }
      if (nextStartDate >= nextEndDate) {
        throw new Error("endDate must be after startDate");
      }

      const set: Partial<typeof promotions.$inferInsert> = {};
      if (payload.code != null) set.code = normalizeCode(payload.code);
      if (payload.title != null) set.title = payload.title.trim();
      if (payload.description != null) set.description = payload.description.trim();
      if (payload.discountType != null) set.discountType = payload.discountType;
      if (payload.discountValue != null) set.discountValue = payload.discountValue;
      if (payload.minOrderAmount != null) set.minOrderAmount = money(payload.minOrderAmount);
      if (payload.startDate != null) set.startDate = nextStartDate;
      if (payload.endDate != null) set.endDate = nextEndDate;
      if (payload.active != null) set.active = payload.active;
      // For these three, null means "no limit" and is a real value.
      if (payload.maxDiscountAmount !== undefined) {
        set.maxDiscountAmount = maybeMoney(payload.maxDiscountAmount);
      }
      if (payload.usageLimit !== undefined) set.usageLimit = int4(payload.usageLimit);
      if (payload.usageLimitPerUser !== undefined) {
        set.usageLimitPerUser = int4(payload.usageLimitPerUser);
      }

      // updatedAt always: Drizzle throws "No values to set" on an empty set.
      const [row] = await tx
        .update(promotions)
        .set({ ...set, updatedAt: sql`now()` })
        .where(eq(promotions.id, promotionId))
        .returning();

      if (Array.isArray(payload.productIds)) {
        await replaceProductIds(tx, promotionId, payload.productIds);
      }
      return normalizePromotion((await withProductIds([row], tx))[0]);
    });
  } catch (err) {
    return rethrowDb(err);
  }
};

export const deletePromotion = guardDb(async (
  promotionId: string,
  // When provided (seller context), the promotion must be owned by this seller.
  requesterSellerId?: string,
) => {
  if (!isUuid(promotionId)) throw new Error("Promotion not found");
  const promotion = await findRecord(promotionId);
  if (!promotion) throw new Error("Promotion not found");
  if (
    requesterSellerId !== undefined &&
    promotion.sellerId !== requesterSellerId
  ) {
    throw new Error("Promotion not found");
  }
  // was promotion.deleteOne(); child rows go with it (ON DELETE CASCADE).
  await getDb().delete(promotions).where(eq(promotions.id, promotionId));

  return normalizePromotion(promotion);
});

export const validatePromotion = async (
  userId: string,
  payload: ValidatePromotionInput,
) => {
  try {
    if (!isStorableText(payload.code)) throw new Error("Promotion not found");
    const [row] = await getDb()
      .select()
      .from(promotions)
      .where(eq(promotions.code, normalizeCode(payload.code)))
      .limit(1);
    if (!row) throw new Error("Promotion not found");

    const [promotion] = await withProductIds([row]);
    const used = await getUserRedemptionCount(getDb(), row.id, userId);
    const pricing = ensurePromotionUsable(promotion, payload.items, used, await dbNow(getDb()));

    return {
      promotion: normalizePromotion(promotion),
      ...pricing,
    };
  } catch (err) {
    return rethrowDb(err);
  }
};

/**
 * B4: the old read-modify-save let concurrent redeems all pass the limit
 * check. Now the promotion row is locked (FOR UPDATE) for the whole
 * transaction, so redeems of one code run one after another and both the
 * total and the per-user limit hold. Every statement uses `tx`.
 */
export const redeemPromotion = async (
  userId: string,
  payload: ValidatePromotionInput,
) => {
  try {
    if (!isStorableText(payload.code)) throw new Error("Promotion not found");
    return await getDb().transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(promotions)
        .where(eq(promotions.code, normalizeCode(payload.code)))
        .for("update");
      if (!row) throw new Error("Promotion not found");

      const [promotion] = await withProductIds([row], tx);
      // Read after the lock: sees every redeem that committed before us.
      const used = await getUserRedemptionCount(tx, row.id, userId);
      // Throws on any rule → the transaction rolls back, nothing is written.
      const pricing = ensurePromotionUsable(promotion, payload.items, used, await dbNow(tx));

      // was usedCount += 1 … save()
      const [updated] = await tx
        .update(promotions)
        .set({ usedCount: sql`${promotions.usedCount} + 1`, updatedAt: sql`now()` })
        .where(eq(promotions.id, row.id))
        .returning();
      // was redemptions.push / redemption.count += 1
      await tx
        .insert(promotionRedemptions)
        .values({ promotionId: row.id, userId, count: 1 })
        .onConflictDoUpdate({
          target: [promotionRedemptions.promotionId, promotionRedemptions.userId],
          set: {
            count: sql`${promotionRedemptions.count} + 1`,
            lastRedeemedAt: sql`now()`,
          },
        });

      return {
        promotion: normalizePromotion({ ...updated, productIds: promotion.productIds }),
        ...pricing,
      };
    });
  } catch (err) {
    return rethrowDb(err);
  }
};
