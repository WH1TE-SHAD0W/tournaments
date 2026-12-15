CREATE TYPE "public"."player_source" AS ENUM('qr', 'admin');--> statement-breakpoint
CREATE TYPE "public"."player_status" AS ENUM('active', 'withdrawn', 'waitlist', 'pending');--> statement-breakpoint
CREATE TABLE "players" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"age" integer NOT NULL,
	"sex" text NOT NULL,
	"phone" text,
	"email" text,
	"status" "player_status" DEFAULT 'active' NOT NULL,
	"source" "player_source" DEFAULT 'qr' NOT NULL,
	"division_id" uuid,
	"personal_token_hash" text NOT NULL,
	"is_duplicate" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
