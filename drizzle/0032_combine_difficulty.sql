CREATE TABLE "combine_difficulty" (
	"theme_code" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"entries" jsonb NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "combine_difficulty" ADD CONSTRAINT "combine_difficulty_theme_code_combine_themes_code_fk" FOREIGN KEY ("theme_code") REFERENCES "public"."combine_themes"("code") ON DELETE cascade ON UPDATE cascade;