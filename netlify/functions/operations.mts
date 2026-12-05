import type { Config } from "@netlify/functions";
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "../../db/index.js";
import { operationRecords } from "../../db/schema.js";
import { normaliseExpense } from '../../expense-ledger.mjs';
import { hostingCategories, normaliseHostingRecord } from '../../hosting-records.mjs';
import { linkedWorkspace, workspaceOwner } from '../lib/workspace-owner.mjs';
import { validPropertyId, validSchedule } from '../../workspace-records.mjs';
import { calendarChannels, calendarDate, normaliseCalendar } from '../../ical-ops-connector.mjs';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const publicColumns = {
  id: operationRecords.id, propertyId: operationRecords.propertyId, category: operationRecords.category,
  title: operationRecords.title, status: operationRecords.status, dueDate: operationRecords.dueDate,
  details: operationRecords.details, createdAt: operationRecords.createdAt,
};

export default async (req: Request) => {
  try {
    const url = new URL(req.url);
    const ownerKey = await workspaceOwner(req);
    if (!ownerKey) return json({ error: "Workspace access unavailable" }, 401);

    if (req.method === "GET") {
      const propertyId = url.searchParams.get("propertyId")?.slice(0, 80);
      if (!propertyId) return json({ error: "Missing property" }, 400);
      // The beta Netlify adapter currently exposes duplicate internal SQL types at query boundaries.
      const lookup = and(eq(operationRecords.ownerKey as any, ownerKey), eq(operationRecords.propertyId as any, propertyId)) as any;
      const records = await db.select(publicColumns).from(operationRecords)
        .where(lookup).orderBy(desc(operationRecords.createdAt as any) as any);
      return json(records);
    }

    if (req.method === "POST") {
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid record' }, 422);
      if (body.category === 'calendar' || body.category === 'calendar-clean') {
        const {propertyId, category, channel, dueDate, status} = body;
        const isFeed = category === 'calendar';
        const entries = isFeed ? normaliseCalendar(body.entries) : null;
        if (!validPropertyId(propertyId) || (isFeed ? !calendarChannels.includes(channel) || !entries :
          !calendarDate(dueDate) || !['open', 'complete'].includes(status))) {
          return json({error: 'Choose a property and provide valid calendar dates.'}, 422);
        }
        if (req.headers.has('x-aegislet-account')) {
          const workspace = await linkedWorkspace(ownerKey);
          if (!workspace?.properties.some(property => property.id === propertyId)) return json({error: 'This property is not in your account workspace.'}, 404);
        }
        const id = createHash('sha256').update(JSON.stringify([ownerKey, propertyId, category, isFeed ? channel : dueDate])).digest('hex');
        const entry = {
          title: isFeed ? channel : 'Calendar changeover',
          status: isFeed ? 'open' : status,
          dueDate: isFeed ? null : dueDate,
          details: (isFeed ? {entries: JSON.stringify(entries)} : {}) as Record<string, string>,
        };
        const [record] = await db.insert(operationRecords).values({id, ownerKey, propertyId, category, ...entry})
          .onConflictDoUpdate({target: operationRecords.id, set:entry}).returning(publicColumns);
        return json(record);
      }
      if (hostingCategories.includes(body.category)) {
        const {propertyId, category} = body;
        const entry = normaliseHostingRecord(category, body.title, body.details, body.dueDate);
        if (!validPropertyId(propertyId) || !entry) return json({error: 'Check the required fields, dates and amounts.'}, 422);
        if (req.headers.has('x-aegislet-account')) {
          const workspace = await linkedWorkspace(ownerKey);
          if (!workspace?.properties.some(property => property.id === propertyId)) return json({error: 'This property is not in your account workspace.'}, 404);
        }
        const singleton = category === 'guidebook' || category === 'booking';
        const id = singleton ? createHash('sha256').update(JSON.stringify([ownerKey, propertyId, category])).digest('hex') : crypto.randomUUID();
        const insert = db.insert(operationRecords).values({id, ownerKey, propertyId, category, ...entry});
        const [record] = await (singleton ? insert.onConflictDoUpdate({target: operationRecords.id, set: entry}) : insert).returning(publicColumns);
        return json(record, singleton ? 200 : 201);
      }
      if (body.category === 'renewals' && Object.hasOwn(body, 'schedule')) {
        const {propertyId, schedule, leadTime} = body;
        if (!validPropertyId(propertyId) || !validSchedule(schedule) || ![14, 30, 60, 90].includes(leadTime)) {
          return json({error: 'Choose a property, valid renewal dates and a reminder lead time.'}, 422);
        }
        if (req.headers.has('x-aegislet-account')) {
          const workspace = await linkedWorkspace(ownerKey);
          if (!workspace?.properties.some(property => property.id === propertyId)) return json({error: 'This property is not in your account workspace.'}, 404);
        }
        const records = new Map<string, typeof operationRecords.$inferInsert>();
        for (const item of schedule) {
          const title = item.title.trim();
          const id = createHash('sha256').update(JSON.stringify([ownerKey, propertyId, title, item.dueDate])).digest('hex');
          records.set(id, {id, ownerKey, propertyId, title, dueDate:item.dueDate, category:'renewals', details:{
            leadTime: `${leadTime} days before`, notes:'Planning date from the renewal calculator. Verify against your records.',
          }});
        }
        const inserted = await db.insert(operationRecords).values([...records.values()]).onConflictDoNothing().returning({id:operationRecords.id});
        return json({added:inserted.length, skipped:schedule.length - inserted.length}, 201);
      }
      const allowed = ["cleaners", "maintenance", "issues", "inventory", "renewals", "contractors", "multifuel", "expenses"];
      if (!body.propertyId || !body.title || typeof body.category !== 'string' || !allowed.includes(body.category)) return json({ error: "Invalid record" }, 422);
      const expense = body.category === "expenses" ? normaliseExpense(body.title, body.details) : null;
      if (body.category === "expenses" && !expense) return json({ error: "Enter a description, valid date, category and positive GBP amount (up to two decimal places)." }, 422);
      if (body.category === "multifuel") {
        const details = body.details as Record<string, unknown> | undefined;
        const validDate = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
        if (typeof body.title !== "string" || !body.title.trim() || !details || typeof details.engineer !== "string" || !details.engineer.trim() || !validDate(details.serviceDate)) return json({ error: "A stove or fire, valid service date and engineer are required" }, 422);
        if ((body.dueDate && !validDate(body.dueDate)) || (details.sweepDate && !validDate(details.sweepDate))) return json({ error: "Use valid dates for the next service and chimney sweep" }, 422);
      }
      const [record] = await db.insert(operationRecords).values({
        id: crypto.randomUUID(), ownerKey, propertyId: String(body.propertyId).slice(0, 80),
        category: body.category, title: expense?.title ?? String(body.title).slice(0, 180),
        dueDate: !expense && body.dueDate ? String(body.dueDate).slice(0, 10) : null,
        details: expense?.details ?? (typeof body.details === "object" && body.details ? body.details as Record<string, string> : {}),
      }).returning(publicColumns);
      return json(record, 201);
    }

    if (req.method === 'DELETE' && url.searchParams.has('calendarPropertyId')) {
      const propertyId = url.searchParams.get('calendarPropertyId');
      if (!validPropertyId(propertyId)) return json({error: 'Choose a valid property.'}, 422);
      if (req.headers.has('x-aegislet-account')) {
        const workspace = await linkedWorkspace(ownerKey);
        if (!workspace?.properties.some(property => property.id === propertyId)) return json({error: 'This property is not in your account workspace.'}, 404);
      }
      const match = and(eq(operationRecords.ownerKey as any, ownerKey), eq(operationRecords.propertyId as any, propertyId),
        inArray(operationRecords.category as any, ['calendar', 'calendar-clean']) as any) as any;
      await db.delete(operationRecords).where(match);
      return new Response(null, {status:204});
    }

    const id = url.searchParams.get("id")?.slice(0, 80);
    if (!id) return json({ error: "Missing record" }, 400);
    const match = and(eq(operationRecords.id as any, id), eq(operationRecords.ownerKey as any, ownerKey)) as any;
    if (req.method === "PATCH") {
      const body = await req.json() as { status?: string };
      const status = body.status === 'complete' || body.status === 'in-progress' ? body.status : 'open';
      const [record] = await db.update(operationRecords).set({ status }).where(match).returning(publicColumns);
      return record ? json(record) : json({ error: "Not found" }, 404);
    }
    if (req.method === "DELETE") {
      await db.delete(operationRecords).where(match);
      return new Response(null, { status: 204 });
    }
    return json({ error: "Method not allowed" }, 405);
  } catch {
    console.error("Operations API error");
    return json({ error: "Operations service unavailable" }, 500);
  }
};

export const config: Config = { path: "/api/operations" };
