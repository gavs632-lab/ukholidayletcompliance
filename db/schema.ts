import { index, jsonb, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

export const operationRecords = pgTable("operation_records", {
  id: text("id").primaryKey(),
  ownerKey: text("owner_key").notNull(),
  propertyId: text("property_id").notNull(),
  category: text("category").notNull(),
  title: text("title").notNull(),
  status: text("status").notNull().default("open"),
  dueDate: text("due_date"),
  details: jsonb("details").$type<Record<string, string>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [index("operation_records_lookup_idx").on(table.ownerKey, table.propertyId)]);

export const propertyPhotos = pgTable("property_photos", {
  id: text("id").primaryKey(),
  ownerKey: text("owner_key").notNull(),
  propertyId: text("property_id").notNull(),
  section: text("section").notNull(),
  kind: text("kind").notNull().default("evidence"),
  expiryDate: text("expiry_date"),
  contractorNotes: text("contractor_notes").notNull().default(""),
  blobKey: text("blob_key").notNull(),
  caption: text("caption").notNull().default(""),
  contentType: text("content_type").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [index("property_photos_lookup_idx").on(table.ownerKey, table.propertyId, table.section)]);

export const workspacePreferences = pgTable("workspace_preferences", {
  ownerKey: text("owner_key").primaryKey(),
  language: text("language").notNull().default("en"),
});

// Separate from legacy device workspaces: reports belong to a verified Identity user.
export const complianceReports = pgTable("compliance_reports", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  report: jsonb("report").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [index("compliance_reports_user_idx").on(table.userId, table.createdAt)]);

export const changeoverLinks = pgTable("changeover_links", {
  ownerKey: text("owner_key").notNull(),
  propertyId: text("property_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  propertyName: text("property_name").notNull(),
  tasks: jsonb("tasks").$type<string[]>().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, table => [primaryKey({ columns: [table.ownerKey, table.propertyId] })]);

export const syncedWorkspaces = pgTable("synced_workspaces", {
  userId: text("user_id").primaryKey(),
  ownerKey: text("owner_key").notNull().unique(),
  revision: text("revision").notNull(),
  properties: jsonb("properties").$type<Record<string, unknown>[]>().notNull(),
});
