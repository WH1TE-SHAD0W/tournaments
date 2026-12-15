CREATE TABLE "divisions" (
	"id" text PRIMARY KEY NOT NULL,
	"tournament_id" text NOT NULL,
	"name" text NOT NULL,
	"min_age" integer DEFAULT 0 NOT NULL,
	"max_age" integer DEFAULT 120 NOT NULL,
	"sex_rule" text DEFAULT 'any' NOT NULL,
	"group_size" integer DEFAULT 4 NOT NULL,
	"group_count" integer,
	"qualifiers_count" integer DEFAULT 2 NOT NULL,
	"bracket_mode" text DEFAULT 'single_elimination' NOT NULL,
	"tie_decider" text DEFAULT 'head_to_head' NOT NULL,
	"best_of_overrides" text DEFAULT '{}' NOT NULL,
	"stage" text DEFAULT 'pool' NOT NULL,
	"start_time" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "divisions" ADD CONSTRAINT "divisions_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE cascade ON UPDATE no action;