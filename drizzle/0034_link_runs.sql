CREATE TABLE "link_runs" (
	"user_id" text NOT NULL,
	"day" text NOT NULL,
	"moves" integer DEFAULT 0 NOT NULL,
	"hints" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"gave_up_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "link_runs_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
ALTER TABLE "link_runs" ADD CONSTRAINT "link_runs_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;