CREATE TABLE "diploma_template" (
	"tournament_id" text PRIMARY KEY NOT NULL,
	"places" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "diploma_template" ADD CONSTRAINT "diploma_template_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE cascade ON UPDATE no action;