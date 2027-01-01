ALTER TABLE "agent_notes" DROP CONSTRAINT "agent_notes_kind_valid";--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD COLUMN "reason_value" integer;--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD COLUMN "reason_area" text;--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD COLUMN "reason_text" text;--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD COLUMN "reason_read" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD COLUMN "reason_facts" jsonb;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN "borrow" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN "tries" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "dispatches" ADD COLUMN "next_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_notes" ADD CONSTRAINT "agent_notes_kind_valid" CHECK (kind IN ('retried', 'asked_driver', 'asked_on_duty', 'needs_more', 'advice', 'auto_sent', 'grouped', 'late', 'forecast', 'borrowing', 'lent'));--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD CONSTRAINT "dispatch_offers_reason_valid" CHECK (reason IN ('many', 'far', 'later', 'direction', 'off', 'other'));