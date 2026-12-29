CREATE TABLE "agent_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"hub_id" uuid NOT NULL,
	"dispatch_id" uuid,
	"driver_id" text,
	"kind" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_notes_kind_valid" CHECK (kind IN ('retried', 'asked_driver', 'asked_on_duty', 'needs_more', 'advice'))
);
--> statement-breakpoint
ALTER TABLE "agent_notes" ADD CONSTRAINT "agent_notes_hub_id_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_notes_hub_idx" ON "agent_notes" USING btree ("hub_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_notes_driver_idx" ON "agent_notes" USING btree ("driver_id","created_at");