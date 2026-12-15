CREATE TABLE "tournaments" (
	"id" text PRIMARY KEY DEFAULT 'current' NOT NULL,
	"name" text NOT NULL,
	"date" text NOT NULL,
	"venue" text NOT NULL,
	"status" text DEFAULT 'Draft' NOT NULL,
	"settings" text DEFAULT '{}' NOT NULL,
	"registration_key_hash" text,
	"referee_pin_hash" text NOT NULL,
	"pin_version" integer DEFAULT 1 NOT NULL,
	"singleton_key" boolean DEFAULT true NOT NULL,
	CONSTRAINT "tournaments_singleton_key_unique" UNIQUE("singleton_key"),
	CONSTRAINT "singleton_tournaments_check" CHECK ("tournaments"."singleton_key" = true)
);
