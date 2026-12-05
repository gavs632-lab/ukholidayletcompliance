CREATE TABLE "property_photos" (
	"id" text PRIMARY KEY,
	"owner_key" text NOT NULL,
	"property_id" text NOT NULL,
	"section" text NOT NULL,
	"blob_key" text NOT NULL,
	"caption" text DEFAULT '' NOT NULL,
	"content_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "property_photos_lookup_idx" ON "property_photos" ("owner_key","property_id","section");