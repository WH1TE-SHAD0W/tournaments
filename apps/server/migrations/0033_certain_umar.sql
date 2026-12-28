CREATE TYPE "public"."member_state" AS ENUM('off', 'club', 'sstz');--> statement-breakpoint
CREATE TYPE "public"."division_pool" AS ENUM('regular', 'sstz');--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "member_state" "member_state" DEFAULT 'off' NOT NULL;--> statement-breakpoint
-- ADM-022 item 9 (#1668): existing club players become `club`. `club_player` keeps its values, so the previous image still works.
UPDATE "players" SET "member_state" = 'club' WHERE "club_player";--> statement-breakpoint
ALTER TABLE "divisions" ADD COLUMN "pool" "division_pool" DEFAULT 'regular' NOT NULL;
