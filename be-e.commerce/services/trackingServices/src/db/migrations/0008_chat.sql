CREATE TABLE "chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"thread_id" uuid NOT NULL,
	"sender_id" text NOT NULL,
	"from_driver" boolean NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_length" CHECK (char_length(text) BETWEEN 1 AND 1000)
);
--> statement-breakpoint
CREATE TABLE "chat_threads" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"driver_id" text NOT NULL,
	"hub_id" uuid,
	"peer_driver_id" text,
	"shipment_id" uuid,
	"driver_read_id" uuid,
	"other_read_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_threads_driver_hub_unique" UNIQUE("driver_id","hub_id"),
	CONSTRAINT "chat_threads_driver_peer_unique" UNIQUE("driver_id","peer_driver_id"),
	CONSTRAINT "chat_threads_driver_shipment_unique" UNIQUE("driver_id","shipment_id"),
	CONSTRAINT "chat_threads_one_end" CHECK (num_nonnulls(hub_id, peer_driver_id, shipment_id) = 1)
);
--> statement-breakpoint
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_thread_id_chat_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."chat_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_threads" ADD CONSTRAINT "chat_threads_hub_id_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_threads" ADD CONSTRAINT "chat_threads_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_messages_thread_idx" ON "chat_messages" USING btree ("thread_id","id");--> statement-breakpoint
CREATE INDEX "chat_messages_sender_idx" ON "chat_messages" USING btree ("sender_id","created_at");--> statement-breakpoint
CREATE INDEX "chat_threads_hub_idx" ON "chat_threads" USING btree ("hub_id");--> statement-breakpoint
CREATE INDEX "chat_threads_peer_idx" ON "chat_threads" USING btree ("peer_driver_id");--> statement-breakpoint
CREATE INDEX "chat_threads_shipment_idx" ON "chat_threads" USING btree ("shipment_id");