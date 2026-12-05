import type { Config } from '@netlify/functions';
import { getUser, verifyRequestOrigin } from '@netlify/identity';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { syncedWorkspaces } from '../../db/schema.js';
import { deviceKey } from '../lib/workspace-owner.mjs';
import { isWorkspaceObject as isObject, validProperties, workspaceMaxBytes } from '../../workspace-records.mjs';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const revisionPattern = /^[a-f0-9-]{36}$/;

export default async (req: Request) => {
  try {
    if (!['GET', 'POST', 'PUT'].includes(req.method)) return json({ error: 'Method not allowed.' }, 405);
    const user = await getUser();
    if (!user) return json({ error: 'Sign in to open your synced workspace.' }, 401);
    const match = eq(syncedWorkspaces.userId as any, user.id);
    const read = async () => {
      const [workspace] = await db.select().from(syncedWorkspaces).where(match as any).limit(1);
      return workspace;
    };
    const view = (workspace: Awaited<ReturnType<typeof read>> | undefined) => ({
      account: user.id,
      workspace: workspace ? { properties: workspace.properties, revision: workspace.revision } : null,
    });
    if (req.method === 'GET') return json(view(await read()));

    if (req.headers.get('x-aegislet-account') !== user.id) return json({ error: 'The signed-in account changed. Reopen your workspace.' }, 401);
    try { verifyRequestOrigin(req); } catch { return json({ error: 'Request origin not allowed.' }, 403); }
    const raw = await req.text();
    if (new TextEncoder().encode(raw).length > workspaceMaxBytes) return json({ error: 'This workspace exceeds the sync size limit.' }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return json({ error: 'Invalid request.' }, 400); }
    if (!isObject(body) || !validProperties(body.properties)) return json({ error: 'Some property data could not be synced.' }, 422);

    if (req.method === 'POST') {
      const ownerKey = deviceKey(req);
      if (!ownerKey) return json({ error: 'Invalid browser workspace.' }, 422);
      const [created] = await db.insert(syncedWorkspaces).values({ userId: user.id, ownerKey, revision: crypto.randomUUID(), properties: body.properties })
        .onConflictDoNothing().returning();
      if (created) return json(view(created), 201);
      const existing = await read();
      if (existing?.ownerKey === ownerKey) return json(view(existing));
      return json({ error: existing ? 'This account already has a synced workspace. Reopen it before making changes.' : 'This browser workspace is already linked to an account.' }, 409);
    }

    const { revision, nextRevision } = body;
    if (typeof revision !== 'string' || typeof nextRevision !== 'string' || !revisionPattern.test(revision) || !revisionPattern.test(nextRevision) || revision === nextRevision) return json({ error: 'Invalid workspace version.' }, 422);
    const [saved] = await db.update(syncedWorkspaces).set({ revision: nextRevision, properties: body.properties })
      .where(and(match, eq(syncedWorkspaces.revision as any, revision)) as any).returning();
    if (saved) return json(view(saved));
    const current = await read();
    if (current?.revision === nextRevision) return json(view(current));
    return json({ error: 'A newer workspace version was saved on another device.' }, 409);
  } catch {
    return json({ error: 'Workspace sync is unavailable. Try again shortly.' }, 500);
  }
};

export const config: Config = { path: '/api/workspace-sync' };
