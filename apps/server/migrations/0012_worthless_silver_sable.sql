ALTER TABLE "divisions" ALTER COLUMN "bracket_mode" SET DEFAULT 'byes';--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "final_placing" integer;--> statement-breakpoint
ALTER TABLE "divisions" ADD COLUMN "qualifiers_mode" text DEFAULT 'per_group' NOT NULL;--> statement-breakpoint
ALTER TABLE "divisions" ADD COLUMN "tie_draw" jsonb;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "next_match_slot" text;--> statement-breakpoint
ALTER TABLE "matches" ADD COLUMN "loser_next_match_slot" text;--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_final_placing_range" CHECK ("players"."final_placing" IS NULL OR "players"."final_placing" BETWEEN 1 AND 4);
--> statement-breakpoint
-- Hand-added (drizzle does not convert data): the old bracket modes become `byes` (owner's answer on #186).
UPDATE "divisions" SET "bracket_mode" = 'byes' WHERE "bracket_mode" NOT IN ('byes', 'play_in');
