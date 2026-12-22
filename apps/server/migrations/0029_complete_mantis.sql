CREATE TYPE "public"."sponsor_category" AS ENUM('main', 'catering', 'media', 'other');--> statement-breakpoint
CREATE TABLE "sponsors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tournament_id" text NOT NULL,
	"name" text NOT NULL,
	"category" "sponsor_category" DEFAULT 'other' NOT NULL,
	"public_text" text,
	"website_url" text,
	"logo_key" text,
	"logo_content_type" text,
	"catering_item" text,
	"thank_you_text" text,
	"sort_order" integer NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sponsors" ADD CONSTRAINT "sponsors_tournament_id_tournaments_id_fk" FOREIGN KEY ("tournament_id") REFERENCES "public"."tournaments"("id") ON DELETE cascade ON UPDATE no action;