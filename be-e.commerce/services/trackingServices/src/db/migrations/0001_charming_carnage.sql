CREATE TABLE "shipper_locations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"shipment_id" uuid,
	"shipper_id" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"accuracy_m" double precision,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shippers" (
	"user_id" text PRIMARY KEY NOT NULL,
	"hub_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hub_links" DROP CONSTRAINT "hub_links_mode_valid";--> statement-breakpoint
ALTER TABLE "hubs" DROP CONSTRAINT "hubs_type_valid";--> statement-breakpoint
ALTER TABLE "hubs" DROP CONSTRAINT "hubs_region_valid";--> statement-breakpoint
ALTER TABLE "shipment_legs" DROP CONSTRAINT "shipment_legs_mode_valid";--> statement-breakpoint
ALTER TABLE "shipments" DROP CONSTRAINT "shipments_status_valid";--> statement-breakpoint
ALTER TABLE "tracking_events" DROP CONSTRAINT "tracking_events_type_valid";--> statement-breakpoint
ALTER TABLE "hubs" ADD COLUMN "country" text DEFAULT 'VN' NOT NULL;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "sim_speed" integer;--> statement-breakpoint
ALTER TABLE "shipper_locations" ADD CONSTRAINT "shipper_locations_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shippers" ADD CONSTRAINT "shippers_hub_id_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shipper_locations_recorded_at_idx" ON "shipper_locations" USING btree ("recorded_at");--> statement-breakpoint
ALTER TABLE "hub_links" ADD CONSTRAINT "hub_links_mode_valid" CHECK (mode IN ('road', 'air', 'sea'));--> statement-breakpoint
ALTER TABLE "hubs" ADD CONSTRAINT "hubs_type_valid" CHECK (type IN ('pickup', 'sorting', 'delivery', 'customs'));--> statement-breakpoint
ALTER TABLE "hubs" ADD CONSTRAINT "hubs_region_valid" CHECK (region IN ('north', 'central', 'south', 'intl'));--> statement-breakpoint
ALTER TABLE "shipment_legs" ADD CONSTRAINT "shipment_legs_mode_valid" CHECK (mode IN ('road', 'air', 'sea', 'last_mile'));--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_status_valid" CHECK (status IN ('created', 'picked_up', 'in_transit', 'in_customs', 'at_hub', 'out_for_delivery', 'delivered', 'cancelled'));--> statement-breakpoint
ALTER TABLE "tracking_events" ADD CONSTRAINT "tracking_events_type_valid" CHECK (type IN ('picked_up', 'arrived_hub', 'departed_hub', 'customs_cleared', 'out_for_delivery', 'delivered', 'failed_attempt'));