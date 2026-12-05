import { createHash, randomBytes } from "node:crypto";
import type { Config } from "@netlify/functions";
import { and, eq, gt } from "drizzle-orm";
import { db } from "../../db/index.js";
import { changeoverLinks } from "../../db/schema.js";
import { linkedWorkspace, workspaceOwner } from '../lib/workspace-owner.mjs';

const headers = { "Cache-Control": "no-store" };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const validId = (value: string | null) => !!value && /^[a-zA-Z0-9-]{1,80}$/.test(value);
const expired = () => json({ error: "This link is invalid, expired or revoked. Ask the host for a new one." }, 404);

async function readObject(req: Request) {
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json") return null;
  const reader = req.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 20_000) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const data = JSON.parse(text + decoder.decode());
    return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export default async (req: Request) => {
  const url = new URL(req.url);
  const now = new Date();
  try {
    if (url.pathname === "/api/changeover-checklist") {
      if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
      const data = await readObject(req);
      if (typeof data?.token !== "string" || !/^[a-f0-9]{64}$/.test(data.token)) return expired();
      const [checklist] = await db.select({ ownerKey: changeoverLinks.ownerKey, propertyId: changeoverLinks.propertyId, propertyName: changeoverLinks.propertyName, tasks: changeoverLinks.tasks, expiresAt: changeoverLinks.expiresAt })
        .from(changeoverLinks).where(and(eq(changeoverLinks.tokenHash as any, hash(data.token)), gt(changeoverLinks.expiresAt as any, now)) as any).limit(1);
      if (!checklist) return expired();
      const workspace = await linkedWorkspace(checklist.ownerKey);
      if (workspace && !workspace.properties.some(property => property.id === checklist.propertyId)) return expired();
      return json({ propertyName: checklist.propertyName, tasks: checklist.tasks, expiresAt: checklist.expiresAt });
    }

    const ownerKey = await workspaceOwner(req);
    if (!ownerKey) return json({ error: "Workspace access unavailable" }, 401);
    const propertyId = url.searchParams.get("propertyId");
    if (!propertyId || !validId(propertyId)) return json({ error: "Invalid property" }, 400);
    const scope = and(eq(changeoverLinks.ownerKey as any, ownerKey), eq(changeoverLinks.propertyId as any, propertyId));

    if (req.method === "GET") {
      const [active] = await db.select({ expiresAt: changeoverLinks.expiresAt }).from(changeoverLinks)
        .where(and(scope, gt(changeoverLinks.expiresAt as any, now)) as any).limit(1);
      return json({ expiresAt: active?.expiresAt ?? null });
    }
    if (req.method === "DELETE") {
      await db.delete(changeoverLinks).where(scope as any);
      return new Response(null, { status: 204, headers });
    }
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

    const data = await readObject(req);
    const propertyName = typeof data?.propertyName === "string" ? data.propertyName.trim() : "";
    const tasks = Array.isArray(data?.tasks) ? data.tasks.map(task => typeof task === "string" ? task.trim() : "") : [];
    const hours = data?.hours;
    if (typeof hours !== "number" || !propertyName || propertyName.length > 120 || tasks.length < 1 || tasks.length > 20 ||
        tasks.some(task => !task || task.length > 200 || /[\r\n]/.test(task)) || ![24, 72, 168].includes(hours)) {
      return json({ error: "Add up to 20 tasks of no more than 200 characters each and choose a link duration." }, 422);
    }
    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(now.getTime() + hours * 3_600_000);
    const snapshot = { tokenHash: hash(token), propertyName, tasks, expiresAt };
    await db.insert(changeoverLinks).values({ ownerKey, propertyId, ...snapshot })
      .onConflictDoUpdate({ target: [changeoverLinks.ownerKey, changeoverLinks.propertyId], set: snapshot });
    return json({ token, expiresAt }, 201);
  } catch {
    return json({ error: "The changeover service is unavailable. Please try again." }, 503);
  }
};

export const config: Config = { path: ["/api/changeover-links", "/api/changeover-checklist"] };
