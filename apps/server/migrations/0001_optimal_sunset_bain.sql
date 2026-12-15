CREATE TABLE "idempotency_requests" (
	"request_id" text PRIMARY KEY NOT NULL,
	"route" text NOT NULL,
	"status" integer NOT NULL,
	"response_body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idempotency_created_at_idx" ON "idempotency_requests" USING btree ("created_at");