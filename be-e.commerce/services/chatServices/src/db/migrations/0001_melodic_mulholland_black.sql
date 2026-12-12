ALTER TABLE "messages" ADD COLUMN "kind" text DEFAULT 'text' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "call_id" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "call_status" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "call_duration_sec" integer;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_call_id_unique" UNIQUE("call_id");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_kind_valid" CHECK ("messages"."kind" in ('text', 'call'));