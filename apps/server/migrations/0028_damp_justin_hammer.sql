ALTER TABLE "players" ADD COLUMN "show_name" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "nickname" text;--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_nickname_length" CHECK (char_length("players"."nickname") <= 30);--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_hidden_name_has_nickname" CHECK ("players"."show_name" OR "players"."nickname" IS NOT NULL);