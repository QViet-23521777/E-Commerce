CREATE TABLE "calls" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"conversation_id" text NOT NULL,
	"caller_id" text NOT NULL,
	"callee_id" text NOT NULL,
	"caller_name" text DEFAULT '' NOT NULL,
	"callee_name" text DEFAULT '' NOT NULL,
	"status" text NOT NULL,
	"end_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accepted_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"duration_sec" integer,
	CONSTRAINT "calls_status_check" CHECK ("calls"."status" in ('ringing','accepted','ended','rejected','missed','cancelled'))
);
--> statement-breakpoint
CREATE INDEX "calls_status_created_idx" ON "calls" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "calls_caller_active_idx" ON "calls" USING btree ("caller_id") WHERE "calls"."status" in ('ringing','accepted');--> statement-breakpoint
CREATE INDEX "calls_callee_active_idx" ON "calls" USING btree ("callee_id") WHERE "calls"."status" in ('ringing','accepted');