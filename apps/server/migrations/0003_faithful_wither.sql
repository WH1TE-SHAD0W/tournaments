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
CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"window_start" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tournaments" (
	"id" text PRIMARY KEY DEFAULT 'current' NOT NULL,
	"name" text NOT NULL,
	"date" text NOT NULL,
	"venue" text NOT NULL,
	"status" text DEFAULT 'Draft' NOT NULL,
	"settings" text DEFAULT '{}' NOT NULL,
	"registration_key_hash" text,
	"referee_pin_hash" text NOT NULL,
	"pin_version" integer DEFAULT 1 NOT NULL,
	"singleton_key" boolean DEFAULT true NOT NULL,
	CONSTRAINT "tournaments_singleton_key_unique" UNIQUE("singleton_key"),
	CONSTRAINT "singleton_tournaments_check" CHECK ("tournaments"."singleton_key" = true)
);
--> statement-breakpoint
CREATE INDEX "audit_entries_created_at_idx" ON "audit_entries" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_entries_match_id_idx" ON "audit_entries" USING btree ("match_id");--> statement-breakpoint
CREATE INDEX "audit_entries_player_id_idx" ON "audit_entries" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "audit_entries_what_idx" ON "audit_entries" USING btree ("what");--> statement-breakpoint
CREATE INDEX "rate_limits_window_start_idx" ON "rate_limits" USING btree ("window_start");