ALTER TABLE "property_photos" ADD COLUMN "kind" text DEFAULT 'evidence' NOT NULL;--> statement-breakpoint
ALTER TABLE "property_photos" ADD COLUMN "expiry_date" text;--> statement-breakpoint
ALTER TABLE "property_photos" ADD COLUMN "contractor_notes" text DEFAULT '' NOT NULL;