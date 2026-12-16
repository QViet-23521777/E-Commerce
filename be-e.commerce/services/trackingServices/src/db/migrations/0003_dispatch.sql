CREATE TABLE "change_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"driver_id" text NOT NULL,
	"type" text NOT NULL,
	"from_value" text NOT NULL,
	"to_value" text NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" text,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "change_requests_type_valid" CHECK (type IN ('kind', 'capacity')),
	CONSTRAINT "change_requests_status_valid" CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn'))
);
--> statement-breakpoint
CREATE TABLE "dispatch_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"dispatch_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"leg_seq" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dispatch_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"hub_id" uuid NOT NULL,
	"driver_id" text,
	"dispatch_id" uuid,
	"type" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dispatch_offers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"dispatch_id" uuid NOT NULL,
	"round" integer NOT NULL,
	"driver_id" text NOT NULL,
	"was_busy" boolean NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	CONSTRAINT "dispatch_offers_status_valid" CHECK (status IN ('open', 'accepted', 'declined', 'expired', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "dispatches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"hub_id" uuid NOT NULL,
	"to_hub_id" uuid,
	"leg_kind" text NOT NULL,
	"status" text NOT NULL,
	"round" integer DEFAULT 1 NOT NULL,
	"first_driver_id" text,
	"driver_id" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "dispatches_leg_kind_valid" CHECK (leg_kind IN ('pickup', 'transfer', 'last_mile')),
	CONSTRAINT "dispatches_status_valid" CHECK (status IN ('offering', 'waiting', 'accepted', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "shipment_legs" ADD COLUMN "carrier_id" text;--> statement-breakpoint
ALTER TABLE "shipment_legs" ADD COLUMN "carrier_done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shipment_legs" ADD COLUMN "transport_company" text;--> statement-breakpoint
ALTER TABLE "shipment_legs" ADD COLUMN "transport_ref" text;--> statement-breakpoint
ALTER TABLE "shippers" ADD COLUMN "kind" text DEFAULT 'shipper' NOT NULL;--> statement-breakpoint
ALTER TABLE "shippers" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "shippers" ADD COLUMN "plate" text;--> statement-breakpoint
ALTER TABLE "shippers" ADD COLUMN "vehicle_type" text;--> statement-breakpoint
ALTER TABLE "shippers" ADD COLUMN "capacity" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "shippers" ADD COLUMN "load_base" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "shippers" ADD COLUMN "on_duty" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "shippers" ADD COLUMN "auto_accept" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "shippers" ADD COLUMN "last_offered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dispatch_items" ADD CONSTRAINT "dispatch_items_dispatch_id_dispatches_id_fk" FOREIGN KEY ("dispatch_id") REFERENCES "public"."dispatches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispatch_items" ADD CONSTRAINT "dispatch_items_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispatch_log" ADD CONSTRAINT "dispatch_log_hub_id_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispatch_offers" ADD CONSTRAINT "dispatch_offers_dispatch_id_dispatches_id_fk" FOREIGN KEY ("dispatch_id") REFERENCES "public"."dispatches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispatches" ADD CONSTRAINT "dispatches_hub_id_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispatches" ADD CONSTRAINT "dispatches_to_hub_id_hubs_id_fk" FOREIGN KEY ("to_hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "change_requests_pending_driver" ON "change_requests" USING btree ("driver_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "change_requests_driver_idx" ON "change_requests" USING btree ("driver_id","created_at");--> statement-breakpoint
CREATE INDEX "dispatch_items_dispatch_idx" ON "dispatch_items" USING btree ("dispatch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dispatch_items_active_shipment" ON "dispatch_items" USING btree ("shipment_id") WHERE active;--> statement-breakpoint
CREATE INDEX "dispatch_log_created_idx" ON "dispatch_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "dispatch_log_driver_idx" ON "dispatch_log" USING btree ("driver_id","created_at");--> statement-breakpoint
CREATE INDEX "dispatch_offers_dispatch_idx" ON "dispatch_offers" USING btree ("dispatch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dispatch_offers_open_dispatch" ON "dispatch_offers" USING btree ("dispatch_id") WHERE status = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "dispatch_offers_open_driver" ON "dispatch_offers" USING btree ("driver_id") WHERE status = 'open';--> statement-breakpoint
CREATE INDEX "dispatches_open_idx" ON "dispatches" USING btree ("created_at") WHERE status IN ('offering', 'waiting');--> statement-breakpoint
CREATE INDEX "dispatches_hub_idx" ON "dispatches" USING btree ("hub_id","created_at");--> statement-breakpoint
CREATE INDEX "shipment_legs_carrier_idx" ON "shipment_legs" USING btree ("carrier_id") WHERE carrier_done_at IS NULL;--> statement-breakpoint
ALTER TABLE "shippers" ADD CONSTRAINT "shippers_code_unique" UNIQUE("code");--> statement-breakpoint
ALTER TABLE "shippers" ADD CONSTRAINT "shippers_kind_valid" CHECK (kind IN ('shipper', 'truck'));--> statement-breakpoint
UPDATE "shipment_legs" l SET "carrier_id" = s."shipper_id" FROM "shipments" s WHERE s."id" = l."shipment_id" AND s."status" = 'out_for_delivery' AND s."shipper_id" IS NOT NULL AND l."seq" = s."current_leg_seq" AND l."carrier_id" IS NULL;
