CREATE TABLE "live_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"user_name" text NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "live_sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"seller_id" text NOT NULL,
	"seller_name" text DEFAULT 'Shop' NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"room_name" text DEFAULT '' NOT NULL,
	"pinned_product" jsonb,
	"voucher_code" text,
	"voucher_synced" boolean DEFAULT true NOT NULL,
	"peak_viewers" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	CONSTRAINT "live_sessions_status_check" CHECK ("live_sessions"."status" in ('scheduled','live','ended'))
);
--> statement-breakpoint
CREATE INDEX "live_messages_session_created_idx" ON "live_messages" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE INDEX "live_sessions_status_created_idx" ON "live_sessions" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "live_sessions_seller_idx" ON "live_sessions" USING btree ("seller_id","created_at");