CREATE TABLE "user_activities" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" text NOT NULL,
	"activity" text NOT NULL,
	"product_id" text,
	"keyword" text,
	"category_id" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_activities_activity_valid" CHECK ("user_activities"."activity" in ('view','search','click','buy'))
);
--> statement-breakpoint
CREATE INDEX "user_activities_user_created_idx" ON "user_activities" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "user_activities_activity_created_idx" ON "user_activities" USING btree ("activity","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "user_activities_product_activity_idx" ON "user_activities" USING btree ("product_id","activity");