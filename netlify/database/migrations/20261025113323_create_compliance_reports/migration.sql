CREATE TABLE "compliance_reports" (
	"id" text PRIMARY KEY,
	"user_id" text NOT NULL,
	"report" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "compliance_reports_user_idx" ON "compliance_reports" ("user_id","created_at");