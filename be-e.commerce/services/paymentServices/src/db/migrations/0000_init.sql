CREATE TABLE "payment_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"payment_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"product_id" text NOT NULL,
	"catalog_product_id" text,
	"seller_id" text,
	"name" text NOT NULL,
	"image" text,
	"quantity" integer NOT NULL,
	"unit_price" bigint NOT NULL,
	"total_price" bigint NOT NULL,
	CONSTRAINT "payment_items_quantity_positive" CHECK ("payment_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" text NOT NULL,
	"provider" text NOT NULL,
	"order_id" text NOT NULL,
	"amount" bigint NOT NULL,
	"currency" text DEFAULT 'VND' NOT NULL,
	"order_info" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"fulfillment_status" text DEFAULT 'to_confirm' NOT NULL,
	"ship_full_name" text,
	"ship_phone" text,
	"ship_line1" text,
	"ship_city" text,
	"ship_zip" text,
	"shipping_method" text,
	"tracking_no" text,
	"cancelled_at" timestamp with time zone,
	"refunded_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"points_awarded" integer DEFAULT 0 NOT NULL,
	"gw_pay_url" text,
	"gw_deeplink" text,
	"gw_qr_code_url" text,
	"gw_return_url" text,
	"gw_transaction_id" text,
	"gw_result_code" text,
	"gw_message" text,
	"gw_create_request" jsonb,
	"gw_create_response" jsonb,
	"gw_callback_payload" jsonb,
	"gw_callback_at" timestamp with time zone,
	"gw_meta" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "payments_provider_valid" CHECK ("payments"."provider" in ('momo','vnpay','wallet')),
	CONSTRAINT "payments_status_valid" CHECK ("payments"."status" in ('pending','paid','failed')),
	CONSTRAINT "payments_fulfillment_status_valid" CHECK ("payments"."fulfillment_status" in ('to_confirm','processing','shipped','delivered','cancelled')),
	CONSTRAINT "payments_amount_positive" CHECK ("payments"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "points_transactions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" text NOT NULL,
	"type" text NOT NULL,
	"points" integer NOT NULL,
	"value_vnd" bigint,
	"order_id" text,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "points_transactions_type_valid" CHECK ("points_transactions"."type" in ('earn','redeem'))
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" text NOT NULL,
	"balance" bigint DEFAULT 0 NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"lifetime_points" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallets_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "wallets_balance_nonneg" CHECK ("wallets"."balance" >= 0),
	CONSTRAINT "wallets_points_nonneg" CHECK ("wallets"."points" >= 0),
	CONSTRAINT "wallets_lifetime_points_nonneg" CHECK ("wallets"."lifetime_points" >= 0)
);
--> statement-breakpoint
ALTER TABLE "payment_items" ADD CONSTRAINT "payment_items_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_items_payment_idx" ON "payment_items" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "payment_items_seller_idx" ON "payment_items" USING btree ("seller_id");--> statement-breakpoint
CREATE INDEX "payments_user_created_idx" ON "payments" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "payments_provider_idx" ON "payments" USING btree ("provider");--> statement-breakpoint
CREATE INDEX "payments_status_idx" ON "payments" USING btree ("status");--> statement-breakpoint
CREATE INDEX "payments_fulfillment_status_idx" ON "payments" USING btree ("fulfillment_status");--> statement-breakpoint
CREATE INDEX "points_transactions_user_created_idx" ON "points_transactions" USING btree ("user_id","created_at" DESC NULLS LAST);