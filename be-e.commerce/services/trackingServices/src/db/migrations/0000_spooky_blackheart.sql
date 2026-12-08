CREATE TABLE "hub_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"from_hub_id" uuid NOT NULL,
	"to_hub_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"duration_min" integer NOT NULL,
	"distance_km" integer NOT NULL,
	"polyline" text,
	CONSTRAINT "hub_links_from_to_unique" UNIQUE("from_hub_id","to_hub_id"),
	CONSTRAINT "hub_links_mode_valid" CHECK (mode IN ('road', 'air'))
);
--> statement-breakpoint
CREATE TABLE "hub_staff" (
	"user_id" text PRIMARY KEY NOT NULL,
	"hub_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hubs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"region" text NOT NULL,
	"province" text NOT NULL,
	"province_keys" text[] DEFAULT '{}' NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"handling_min" integer NOT NULL,
	CONSTRAINT "hubs_code_unique" UNIQUE("code"),
	CONSTRAINT "hubs_type_valid" CHECK (type IN ('pickup', 'sorting', 'delivery')),
	CONSTRAINT "hubs_region_valid" CHECK (region IN ('north', 'central', 'south'))
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"topic" text NOT NULL,
	"key" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "shipment_legs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"shipment_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"from_hub_id" uuid,
	"to_hub_id" uuid,
	"mode" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"planned_min" integer NOT NULL,
	"departed_at" timestamp with time zone,
	"arrived_at" timestamp with time zone,
	"polyline" text,
	CONSTRAINT "shipment_legs_shipment_seq_unique" UNIQUE("shipment_id","seq"),
	CONSTRAINT "shipment_legs_mode_valid" CHECK (mode IN ('road', 'air', 'last_mile')),
	CONSTRAINT "shipment_legs_status_valid" CHECK (status IN ('pending', 'in_transit', 'done'))
);
--> statement-breakpoint
CREATE TABLE "shipments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"order_id" text NOT NULL,
	"buyer_id" text DEFAULT '' NOT NULL,
	"seller_ids" text[] DEFAULT '{}' NOT NULL,
	"origin_lat" double precision,
	"origin_lng" double precision,
	"dest_lat" double precision,
	"dest_lng" double precision,
	"dest_address" text,
	"status" text NOT NULL,
	"current_leg_seq" integer DEFAULT 1 NOT NULL,
	"shipper_id" text,
	"eta" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipments_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "shipments_status_valid" CHECK (status IN ('created', 'picked_up', 'in_transit', 'at_hub', 'out_for_delivery', 'delivered', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "tracking_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event_id" uuid NOT NULL,
	"shipment_id" uuid NOT NULL,
	"leg_seq" integer NOT NULL,
	"type" text NOT NULL,
	"hub_id" uuid,
	"actor_id" text,
	"actor_role" text,
	"note" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tracking_events_event_id_unique" UNIQUE("event_id"),
	CONSTRAINT "tracking_events_type_valid" CHECK (type IN ('picked_up', 'arrived_hub', 'departed_hub', 'out_for_delivery', 'delivered', 'failed_attempt'))
);
--> statement-breakpoint
ALTER TABLE "hub_links" ADD CONSTRAINT "hub_links_from_hub_id_hubs_id_fk" FOREIGN KEY ("from_hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_links" ADD CONSTRAINT "hub_links_to_hub_id_hubs_id_fk" FOREIGN KEY ("to_hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_staff" ADD CONSTRAINT "hub_staff_hub_id_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_legs" ADD CONSTRAINT "shipment_legs_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_legs" ADD CONSTRAINT "shipment_legs_from_hub_id_hubs_id_fk" FOREIGN KEY ("from_hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_legs" ADD CONSTRAINT "shipment_legs_to_hub_id_hubs_id_fk" FOREIGN KEY ("to_hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_events_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_events_hub_id_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outbox_unpublished_idx" ON "outbox" USING btree ("created_at") WHERE published_at IS NULL;--> statement-breakpoint
CREATE INDEX "tracking_events_shipment_idx" ON "tracking_events" USING btree ("shipment_id","occurred_at");