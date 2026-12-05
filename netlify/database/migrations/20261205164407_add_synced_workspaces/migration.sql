CREATE TABLE "synced_workspaces" (
	"user_id" text PRIMARY KEY,
	"owner_key" text NOT NULL UNIQUE,
	"revision" text NOT NULL,
	"properties" jsonb NOT NULL
);
