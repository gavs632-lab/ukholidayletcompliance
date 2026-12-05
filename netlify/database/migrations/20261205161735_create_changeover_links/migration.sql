CREATE TABLE "changeover_links" (
	"owner_key" text,
	"property_id" text,
	"token_hash" text NOT NULL UNIQUE,
	"property_name" text NOT NULL,
	"tasks" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "changeover_links_pkey" PRIMARY KEY("owner_key","property_id")
);
