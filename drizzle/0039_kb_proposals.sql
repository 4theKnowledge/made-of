CREATE TABLE "kb_audit_counts" (
	"day" text NOT NULL,
	"audit" text NOT NULL,
	"total" integer NOT NULL,
	"summary" jsonb NOT NULL,
	CONSTRAINT "kb_audit_counts_day_audit_pk" PRIMARY KEY("day","audit")
);
--> statement-breakpoint
CREATE TABLE "kb_proposal_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"task_id" text,
	"summary" text,
	"client" text NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kb_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"op" text NOT NULL,
	"target" text NOT NULL,
	"payload" jsonb NOT NULL,
	"expected" jsonb NOT NULL,
	"play_class" text NOT NULL,
	"rationale" text NOT NULL,
	"sources" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"status_reason" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"client" text NOT NULL,
	"created_by" text,
	"review_note" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"applied_at" timestamp with time zone,
	"revert_of" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "admin_audit" ADD COLUMN "client" text;--> statement-breakpoint
ALTER TABLE "admin_audit" ADD COLUMN "proposal_id" uuid;--> statement-breakpoint
ALTER TABLE "kb_proposal_batches" ADD CONSTRAINT "kb_proposal_batches_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_proposals" ADD CONSTRAINT "kb_proposals_batch_id_kb_proposal_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."kb_proposal_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_proposals" ADD CONSTRAINT "kb_proposals_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_proposals" ADD CONSTRAINT "kb_proposals_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kb_proposal_batches_created_idx" ON "kb_proposal_batches" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "kb_proposals_batch_seq_idx" ON "kb_proposals" USING btree ("batch_id","seq");--> statement-breakpoint
CREATE INDEX "kb_proposals_status_idx" ON "kb_proposals" USING btree ("status");