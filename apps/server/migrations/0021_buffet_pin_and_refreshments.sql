CREATE TABLE "refreshments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" text NOT NULL,
	"player_id" uuid NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "refreshments_tournament_player_unique" UNIQUE("tournament_id","player_id")
);
--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN "buffet_pin_hash" text;--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN "buffet_pin_encrypted" text;--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN "buffet_pin_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "refreshments" ADD CONSTRAINT "refreshments_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refreshments" ADD CONSTRAINT "refreshments_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;