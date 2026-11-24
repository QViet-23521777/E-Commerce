CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"buyer_id" text NOT NULL,
	"shop_id" text NOT NULL,
	"buyer_name" text DEFAULT 'Customer' NOT NULL,
	"shop_name" text DEFAULT 'Shop' NOT NULL,
	"shop_avatar" text DEFAULT '' NOT NULL,
	"last_message" text DEFAULT '' NOT NULL,
	"last_sender_role" text DEFAULT 'buyer' NOT NULL,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unread_buyer" integer DEFAULT 0 NOT NULL,
	"unread_shop" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_buyer_shop" UNIQUE("buyer_id","shop_id"),
	CONSTRAINT "conversations_last_sender_role_valid" CHECK ("conversations"."last_sender_role" in ('buyer', 'shop')),
	CONSTRAINT "conversations_unread_nonneg" CHECK ("conversations"."unread_buyer" >= 0 and "conversations"."unread_shop" >= 0)
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"sender_role" text NOT NULL,
	"sender_id" text NOT NULL,
	"text" text NOT NULL,
	"product_ref_product_id" text,
	"product_ref_name" text,
	"product_ref_image" text,
	"product_ref_price" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_sender_role_valid" CHECK ("messages"."sender_role" in ('buyer', 'shop')),
	CONSTRAINT "messages_product_ref_price_nonneg" CHECK ("messages"."product_ref_price" is null or "messages"."product_ref_price" >= 0)
);
--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_shop_last_idx" ON "conversations" USING btree ("shop_id","last_message_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "conversations_buyer_last_idx" ON "conversations" USING btree ("buyer_id","last_message_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "messages_conversation_id_idx" ON "messages" USING btree ("conversation_id","id");