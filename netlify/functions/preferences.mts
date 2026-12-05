import { isSupportedLanguage } from "../../language-options.mjs";
import type { Config } from "@netlify/functions";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { workspacePreferences } from "../../db/schema.js";

const json = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store" },
});

export default async (req: Request) => {
  const ownerKey = req.headers.get("x-staycomply-key");
  if (!ownerKey || ownerKey.length > 80) return json({ error: "Missing or invalid workspace key" }, 400);
  try {
    if (req.method === "GET") {
      const [preferences] = await db.select().from(workspacePreferences)
        .where(eq(workspacePreferences.ownerKey as any, ownerKey) as any).limit(1);
      return json({ language: preferences?.language ?? null });
    }
    if (req.method === "PUT") {
      let body;
      try { body = await req.json(); }
      catch { return json({ error: "Invalid JSON" }, 400); }
      if (!body || !isSupportedLanguage(body.language)) {
        return json({ error: "Unsupported language" }, 422);
      }
      const [preferences] = await db.insert(workspacePreferences)
        .values({ ownerKey, language: body.language })
        .onConflictDoUpdate({ target: workspacePreferences.ownerKey, set: { language: body.language } })
        .returning();
      return json({ language: preferences.language });
    }
    return json({ error: "Method not allowed" }, 405);
  } catch {
    return json({ error: "Language settings are unavailable" }, 503);
  }
};

export const config: Config = { path: "/api/preferences" };
