import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { and, desc, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { propertyPhotos } from "../../db/schema.js";
import { workspaceOwner } from '../lib/workspace-owner.mjs';

const sections = ["properties", "checklist", "gas", "electrical", "unvented", "fire", "insurance", "legionella", "radon", "epc", "utilities", "operations"];
const maximumBytes = 3 * 1024 * 1024;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export default async (req: Request) => {
  try {
    const ownerKey = await workspaceOwner(req);
    if (!ownerKey) return json({ error: "Workspace access unavailable" }, 401);
    const url = new URL(req.url);
    const propertyId = url.searchParams.get("propertyId");
    const section = url.searchParams.get("section");
    if (!propertyId || !/^[a-zA-Z0-9-]{1,80}$/.test(propertyId)) return json({ error: "Invalid property" }, 400);
    if (section !== null && !sections.includes(section)) return json({ error: "Invalid section" }, 400);
    const kind = url.searchParams.get("kind") || "evidence";
    if (!["evidence", "certificate"].includes(kind)) return json({ error: "Invalid attachment type" }, 400);
    const scope = and(eq(propertyPhotos.ownerKey as any, ownerKey), eq(propertyPhotos.propertyId as any, propertyId)) as any;
    const store = getStore({ name: "property-photos", consistency: "strong" });
    const id = url.searchParams.get("id");

    if (req.method === "GET" && !id) {
      if (!section) return json({ error: "Missing section" }, 400);
      const records = await db.select({ id: propertyPhotos.id, caption: propertyPhotos.caption, expiryDate: propertyPhotos.expiryDate, contractorNotes: propertyPhotos.contractorNotes, createdAt: propertyPhotos.createdAt })
        .from(propertyPhotos).where(and(scope, eq(propertyPhotos.section as any, section), eq(propertyPhotos.kind as any, kind)) as any)
        .orderBy(desc(propertyPhotos.createdAt as any) as any);
      return json(records);
    }

    if (req.method === "POST") {
      if (!section) return json({ error: "Missing section" }, 400);
      if (Number(req.headers.get("content-length")) > maximumBytes) return json({ error: "Photo must be under 3 MB" }, 413);
      const bytes = await req.arrayBuffer();
      if (!bytes.byteLength || bytes.byteLength > maximumBytes) return json({ error: "Photo must be under 3 MB" }, 413);
      const signature = new Uint8Array(bytes);
      const contentType = req.headers.get("content-type");
      const jpeg = contentType === "image/jpeg" && signature[0] === 255 && signature[1] === 216 && signature[2] === 255;
      const png = contentType === "image/png" && [137, 80, 78, 71, 13, 10, 26, 10].every((value, position) => signature[position] === value);
      if (!jpeg && !png) return json({ error: "Use a JPEG or PNG photograph" }, 415);
      const expiryDate = url.searchParams.get("expiryDate") || null;
      if (expiryDate && (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) || !Number.isFinite(Date.parse(expiryDate)) || new Date(expiryDate).toISOString().slice(0, 10) !== expiryDate)) return json({ error: "Invalid expiry date" }, 422);
      const contractorNotes = (url.searchParams.get("contractorNotes") || "").slice(0, 1000);
      const photoId = crypto.randomUUID();
      const blobKey = `${ownerKey}/${propertyId}/${photoId}`;
      await store.set(blobKey, bytes);
      try {
        const [record] = await db.insert(propertyPhotos).values({ id: photoId, ownerKey, propertyId, section, kind, expiryDate, contractorNotes, blobKey,
          contentType: contentType!, caption: (url.searchParams.get("caption") || "").slice(0, 240) }).returning({ id: propertyPhotos.id, caption: propertyPhotos.caption, expiryDate: propertyPhotos.expiryDate, contractorNotes: propertyPhotos.contractorNotes, createdAt: propertyPhotos.createdAt });
        return json(record, 201);
      } catch (error) {
        await store.delete(blobKey);
        throw error;
      }
    }

    if (req.method === "GET" && id) {
      const [photo] = await db.select().from(propertyPhotos).where(and(scope, eq(propertyPhotos.id as any, id)) as any);
      if (!photo) return json({ error: "Photo not found" }, 404);
      const bytes = await store.get(photo.blobKey, { type: "arrayBuffer" });
      if (!bytes) return json({ error: "Photo not found" }, 404);
      return new Response(bytes, { headers: { "Content-Type": photo.contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
    }

    if (req.method === "DELETE") {
      const match = id ? and(scope, eq(propertyPhotos.id as any, id)) as any : scope;
      const photos = await db.select().from(propertyPhotos).where(match);
      for (const photo of photos) await store.delete(photo.blobKey);
      await db.delete(propertyPhotos).where(match);
      return new Response(null, { status: 204 });
    }
    return json({ error: "Method not allowed" }, 405);
  } catch {
    return json({ error: "Photographs are unavailable. Please try again." }, 500);
  }
};

export const config: Config = { path: "/api/photos" };
