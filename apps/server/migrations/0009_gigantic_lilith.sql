CREATE TABLE "live_match_states" (
	"match_id" text PRIMARY KEY NOT NULL,
	"current_set" integer DEFAULT 1 NOT NULL,
	"points_a" integer DEFAULT 0 NOT NULL,
	"points_b" integer DEFAULT 0 NOT NULL,
	"first_server" text DEFAULT 'A' NOT NULL,
	"timeout_end" timestamp with time zone,
	"last_tap_seq" integer DEFAULT 0 NOT NULL,
	"undo_history" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "live_match_states" ADD CONSTRAINT "live_match_states_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;