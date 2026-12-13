ALTER TABLE "promotions" ADD COLUMN "live_session_id" text;--> statement-breakpoint
CREATE INDEX "promotions_live_session_id_idx" ON "promotions" USING btree ("live_session_id");