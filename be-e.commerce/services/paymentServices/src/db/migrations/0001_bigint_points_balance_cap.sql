ALTER TABLE "payments" ALTER COLUMN "points_awarded" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "points_transactions" ALTER COLUMN "points" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "wallets" ALTER COLUMN "points" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "wallets" ALTER COLUMN "lifetime_points" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_balance_max" CHECK ("wallets"."balance" <= 9007199254740991);