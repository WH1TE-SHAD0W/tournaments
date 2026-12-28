CREATE TYPE "public"."detection_decision" AS ENUM('confirmed', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."detection_state" AS ENUM('unchecked', 'waiting', 'found', 'none', 'manual_review');--> statement-breakpoint
CREATE TABLE "player_detections" (
	"player_id" uuid PRIMARY KEY NOT NULL,
	"state" "detection_state" DEFAULT 'unchecked' NOT NULL,
	"reason" text,
	"people" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"found_count" integer DEFAULT 0 NOT NULL,
	"decision" "detection_decision",
	"decided_numbers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"licence_until" date,
	"licence_active" boolean,
	"licence_override" boolean,
	"auto_check" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "registry_searches" (
	"word" text PRIMARY KEY NOT NULL,
	"people" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"found_count" integer NOT NULL,
	"men_numbers" jsonb,
	"fetched_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN "detection_on" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "player_detections" ADD CONSTRAINT "player_detections_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "player_detections_next_attempt_at_idx" ON "player_detections" USING btree ("next_attempt_at");--> statement-breakpoint
CREATE INDEX "registry_searches_expires_at_idx" ON "registry_searches" USING btree ("expires_at");