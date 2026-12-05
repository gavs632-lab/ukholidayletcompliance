CREATE TABLE "operation_records" (
	"id" text PRIMARY KEY,
	"owner_key" text NOT NULL,
	"property_id" text NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"due_date" text,
	"details" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "operation_records_lookup_idx" ON "operation_records" ("owner_key","property_id");