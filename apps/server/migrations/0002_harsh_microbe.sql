CREATE TABLE "audit_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"who" varchar(255) NOT NULL,
	"what" varchar(100) NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"match_id" uuid,
	"player_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "audit_entries_created_at_idx" ON "audit_entries" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_entries_match_id_idx" ON "audit_entries" USING btree ("match_id");--> statement-breakpoint
CREATE INDEX "audit_entries_player_id_idx" ON "audit_entries" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "audit_entries_what_idx" ON "audit_entries" USING btree ("what");