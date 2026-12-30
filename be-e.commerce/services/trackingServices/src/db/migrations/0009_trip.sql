CREATE TABLE "last_stops" (
	"user_id" text PRIMARY KEY NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL
);
--> statement-breakpoint
ALTER TABLE "shippers" ADD COLUMN "current_shipment_id" uuid;--> statement-breakpoint
ALTER TABLE "last_stops" ADD CONSTRAINT "last_stops_user_id_shippers_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."shippers"("user_id") ON DELETE cascade ON UPDATE no action;