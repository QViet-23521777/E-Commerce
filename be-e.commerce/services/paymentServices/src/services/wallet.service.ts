import { and, desc, eq, gte, sql } from "drizzle-orm";
import { Conn, getDb } from "../db/client";
import { guardDb } from "../db/pgErrors";
import { pointsTransactions, wallets } from "../db/schema";

// Loyalty economy. Earn 1 point per ₫1,000 spent; redeem each point for ₫10 of
// wallet credit (≈1% cash-back), in blocks of 100 points.
export const POINTS_EARN_PER_VND = 1 / 1000;
export const POINT_VALUE_VND = 10;
export const REDEEM_MIN_POINTS = 100;
export const REDEEM_STEP_POINTS = 100;

export type WalletRow = typeof wallets.$inferSelect;
export type PointsTransactionRow = typeof pointsTransactions.$inferSelect;

export const pointsForAmount = (amount: number): number =>
  Math.floor((Number(amount) || 0) * POINTS_EARN_PER_VND);

// The wallets_balance_max check (balance <= 2^53 - 1) fired: the sum would
// no longer read back exactly as a JS number (Y3).
const mapBalanceCap = (err: unknown): never => {
  const e = err as { constraint?: string; cause?: { constraint?: string } } | null;
  if ((e?.cause?.constraint ?? e?.constraint) === "wallets_balance_max") {
    throw new Error("Balance limit exceeded");
  }
  throw err;
};

// VND has no fractions, and bigint holds at most MAX_SAFE_INTEGER here (B7).
const assertAmount = (amount: number) => {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error("amount must be a positive number");
  }
};

/** Read a wallet without creating one. */
export const findWallet = guardDb(
  async (userId: string, db: Conn = getDb()): Promise<WalletRow | null> => {
    const [row] = await db.select().from(wallets).where(eq(wallets.userId, userId));
    return row ?? null;
  },
);

// Mongo: findOneAndUpdate({ userId }, { $setOnInsert }, { upsert: true })
export const getOrCreateWallet = guardDb(
  async (userId: string, db: Conn = getDb()): Promise<WalletRow> => {
    await db.insert(wallets).values({ userId }).onConflictDoNothing({ target: wallets.userId });
    const [row] = await db.select().from(wallets).where(eq(wallets.userId, userId));
    return row;
  },
);

// Mongo: findOneAndUpdate({ userId }, { $inc: { balance } }, { upsert: true })
export const creditWallet = guardDb(
  async (userId: string, amount: number, db: Conn = getDb()): Promise<WalletRow> => {
    assertAmount(amount);
    const [row] = await db
      .insert(wallets)
      .values({ userId, balance: amount })
      .onConflictDoUpdate({
        target: wallets.userId,
        set: { balance: sql`${wallets.balance} + ${amount}`, updatedAt: sql`now()` },
      })
      .returning()
      .catch(mapBalanceCap);
    return row;
  },
);

// Mongo: findOneAndUpdate({ userId, balance: { $gte: amount } }, { $inc: { balance: -amount } })
export const debitWallet = guardDb(
  async (userId: string, amount: number, db: Conn = getDb()): Promise<WalletRow> => {
    assertAmount(amount);
    const [row] = await db
      .update(wallets)
      .set({ balance: sql`${wallets.balance} - ${amount}`, updatedAt: sql`now()` })
      .where(and(eq(wallets.userId, userId), gte(wallets.balance, amount)))
      .returning();
    if (!row) throw new Error("Insufficient balance");
    return row;
  },
);

// ==================== LOYALTY POINTS ====================

// Credit loyalty points (earn) and bump the lifetime total, plus one "earn"
// history row — both in one transaction. Returns the updated wallet.
export const earnPoints = guardDb(
  async (userId: string, points: number, orderId?: string, db: Conn = getDb()): Promise<WalletRow> => {
    if (!Number.isFinite(points) || points <= 0) {
      return getOrCreateWallet(userId, db);
    }
    return db.transaction(async (tx) => {
      const [row] = await tx
        .insert(wallets)
        .values({ userId, points, lifetimePoints: points })
        .onConflictDoUpdate({
          target: wallets.userId,
          set: {
            points: sql`${wallets.points} + ${points}`,
            lifetimePoints: sql`${wallets.lifetimePoints} + ${points}`,
            updatedAt: sql`now()`,
          },
        })
        .returning();
      await tx.insert(pointsTransactions).values({
        userId,
        type: "earn",
        points,
        orderId: orderId || null,
        note: orderId ? `Earned from order ${orderId}` : "Points earned",
      });
      return row;
    });
  },
);

// Redeem points for wallet credit. Debits points only if the spendable balance
// covers it (lifetimePoints untouched so the tier sticks), credits the wallet by
// points * POINT_VALUE_VND and records a "redeem" row — one transaction.
export const redeemPoints = guardDb(async (userId: string, points: number): Promise<WalletRow> => {
  if (!Number.isInteger(points) || points <= 0) {
    throw new Error("points must be a positive integer");
  }
  if (points < REDEEM_MIN_POINTS) {
    throw new Error(`Minimum redemption is ${REDEEM_MIN_POINTS} points`);
  }
  if (points % REDEEM_STEP_POINTS !== 0) {
    throw new Error(`Points must be redeemed in multiples of ${REDEEM_STEP_POINTS}`);
  }

  const valueVnd = points * POINT_VALUE_VND;

  return getDb().transaction(async (tx) => {
    const [row] = await tx
      .update(wallets)
      .set({
        points: sql`${wallets.points} - ${points}`,
        balance: sql`${wallets.balance} + ${valueVnd}`,
        updatedAt: sql`now()`,
      })
      .where(and(eq(wallets.userId, userId), gte(wallets.points, points)))
      .returning()
      .catch(mapBalanceCap);
    if (!row) throw new Error("Insufficient points");
    await tx.insert(pointsTransactions).values({
      userId,
      type: "redeem",
      points,
      valueVnd,
      note: `Redeemed ${points} points for ${valueVnd} VND wallet credit`,
    });
    return row;
  });
});

// `0`/empty → 20 as before; negatives → 1 (Mongo's limit(-n) returned n).
export const clampLimit = (limit: unknown) =>
  Math.min(Math.max(Math.trunc(Number(limit)) || 20, 1), 100);

export const getPointsHistory = guardDb(
  async (userId: string, limit: unknown = 20): Promise<PointsTransactionRow[]> =>
    getDb()
      .select()
      .from(pointsTransactions)
      .where(eq(pointsTransactions.userId, userId))
      .orderBy(desc(pointsTransactions.createdAt), desc(pointsTransactions.id))
      .limit(clampLimit(limit)),
);
