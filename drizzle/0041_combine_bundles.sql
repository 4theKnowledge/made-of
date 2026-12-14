CREATE TABLE "combine_bundles" (
	"key" text PRIMARY KEY NOT NULL,
	"theme" text NOT NULL,
	"mode" text NOT NULL,
	"bundle" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "combine_runs" ADD COLUMN "bundle_key" text;--> statement-breakpoint
CREATE INDEX "combine_bundles_created_idx" ON "combine_bundles" USING btree ("created_at");