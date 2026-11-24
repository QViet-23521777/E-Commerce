CREATE TABLE "carts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" text NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"coupon_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carts_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "order_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" text NOT NULL,
	"order_id" text NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"subtotal" bigint DEFAULT 0 NOT NULL,
	"discount" bigint DEFAULT 0 NOT NULL,
	"total" bigint DEFAULT 0 NOT NULL,
	"coupon_code" text,
	"method" text DEFAULT 'wallet' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_snapshots_user_order" UNIQUE("user_id","order_id"),
	CONSTRAINT "order_snapshots_method_valid" CHECK ("order_snapshots"."method" in ('wallet', 'momo')),
	CONSTRAINT "order_snapshots_amounts_nonneg" CHECK ("order_snapshots"."subtotal" >= 0 and "order_snapshots"."discount" >= 0 and "order_snapshots"."total" >= 0)
);
--> statement-breakpoint
CREATE INDEX "order_snapshots_user_id_idx" ON "order_snapshots" USING btree ("user_id");