ALTER TABLE "agent_notes" DROP CONSTRAINT "agent_notes_kind_valid";--> statement-breakpoint
ALTER TABLE "change_requests" DROP CONSTRAINT "change_requests_type_valid";--> statement-breakpoint
ALTER TABLE "agent_notes" ADD CONSTRAINT "agent_notes_kind_valid" CHECK (kind IN ('retried', 'asked_driver', 'asked_on_duty', 'needs_more', 'advice', 'auto_sent', 'grouped', 'late', 'forecast'));--> statement-breakpoint
ALTER TABLE "change_requests" ADD CONSTRAINT "change_requests_type_valid" CHECK (type IN ('kind', 'capacity', 'hub'));