ALTER TABLE "divisions" RENAME COLUMN "small_division_choice" TO "one_group_playoff";--> statement-breakpoint
-- DIV-005 item 7 (#1498): the old choices (`one_group`, `straight_to_bracket`) are unused; empty means automatic.
UPDATE "divisions" SET "one_group_playoff" = NULL WHERE "one_group_playoff" IS NOT NULL;
