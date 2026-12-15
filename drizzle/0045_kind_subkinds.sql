ALTER TABLE "items" ADD COLUMN "subkind" text;--> statement-breakpoint
ALTER TABLE "kinds" ADD COLUMN "parent" text;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_subkind_kinds_code_fk" FOREIGN KEY ("subkind") REFERENCES "public"."kinds"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "kinds" ADD CONSTRAINT "kinds_parent_kinds_code_fk" FOREIGN KEY ("parent") REFERENCES "public"."kinds"("code") ON DELETE restrict ON UPDATE cascade;