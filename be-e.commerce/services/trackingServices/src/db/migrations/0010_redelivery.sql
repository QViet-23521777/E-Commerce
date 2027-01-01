ALTER TABLE "shipments" ADD COLUMN "redeliver_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "redeliver_to" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "redeliver_by" text;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_redeliver_by_valid" CHECK ("shipments"."redeliver_by" IN ('buyer', 'system'));