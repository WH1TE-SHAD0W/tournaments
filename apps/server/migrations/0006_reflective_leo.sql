CREATE TABLE "tables" (
	"id" text PRIMARY KEY NOT NULL,
	"tournament_id" text NOT NULL,
	"label" text NOT NULL,
	"status" text DEFAULT 'free' NOT NULL,
	"event_seq" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tables" ADD CONSTRAINT "tables_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE cascade ON UPDATE no action;