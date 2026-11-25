CREATE TABLE "promotion_products" (
	"promotion_id" uuid NOT NULL,
	"product_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "promotion_products_promotion_id_product_id_pk" PRIMARY KEY("promotion_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "promotion_redemptions" (
	"promotion_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"count" integer NOT NULL,
	"last_redeemed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotion_redemptions_promotion_id_user_id_pk" PRIMARY KEY("promotion_id","user_id"),
	CONSTRAINT "promotion_redemptions_count_pos" CHECK ("promotion_redemptions"."count" > 0)
);
--> statement-breakpoint
CREATE TABLE "promotions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"discount_type" text NOT NULL,
	"discount_value" double precision NOT NULL,
	"min_order_amount" bigint DEFAULT 0 NOT NULL,
	"max_discount_amount" bigint,
	"start_date" timestamp with time zone NOT NULL,
	"end_date" timestamp with time zone NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"usage_limit" integer,
	"used_count" integer DEFAULT 0 NOT NULL,
	"usage_limit_per_user" integer,
	"seller_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotions_code_unique" UNIQUE("code"),
	CONSTRAINT "promotions_discount_type_valid" CHECK ("promotions"."discount_type" in ('percentage','fixed')),
	CONSTRAINT "promotions_discount_value_pos" CHECK ("promotions"."discount_value" > 0),
	CONSTRAINT "promotions_min_order_nonneg" CHECK ("promotions"."min_order_amount" >= 0),
	CONSTRAINT "promotions_used_count_nonneg" CHECK ("promotions"."used_count" >= 0),
	CONSTRAINT "promotions_window_valid" CHECK ("promotions"."end_date" > "promotions"."start_date")
);
--> statement-breakpoint
ALTER TABLE "promotion_products" ADD CONSTRAINT "promotion_products_promotion_id_promotions_id_fk" FOREIGN KEY ("promotion_id") REFERENCES "public"."promotions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_redemptions" ADD CONSTRAINT "promotion_redemptions_promotion_id_promotions_id_fk" FOREIGN KEY ("promotion_id") REFERENCES "public"."promotions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "promotions_seller_id_idx" ON "promotions" USING btree ("seller_id");--> statement-breakpoint
CREATE INDEX "promotions_active_window_idx" ON "promotions" USING btree ("active","start_date","end_date");