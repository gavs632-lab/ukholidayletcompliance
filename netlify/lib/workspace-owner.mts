import { getUser, verifyRequestOrigin } from '@netlify/identity';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { syncedWorkspaces } from '../../db/schema.js';

export const deviceKey = (req: Request) => {
  const key = req.headers.get('x-staycomply-key');
  return key && /^[a-zA-Z0-9-]{16,80}$/.test(key) ? key : null;
};

export async function workspaceOwner(req: Request) {
  const account = req.headers.get('x-aegislet-account');
  if (account !== null) {
    const user = await getUser();
    if (!user || user.id !== account) return null;
    if (req.method !== 'GET') {
      try { verifyRequestOrigin(req); } catch { return null; }
    }
    const [workspace] = await db.select({ ownerKey: syncedWorkspaces.ownerKey }).from(syncedWorkspaces)
      .where(eq(syncedWorkspaces.userId as any, user.id) as any).limit(1);
    return workspace?.ownerKey ?? null;
  }

  const key = deviceKey(req);
  if (!key) return null;
  return await linkedWorkspace(key) ? null : key;
}

export async function linkedWorkspace(ownerKey: string) {
  const [workspace] = await db.select({ properties: syncedWorkspaces.properties }).from(syncedWorkspaces)
    .where(eq(syncedWorkspaces.ownerKey as any, ownerKey) as any).limit(1);
  return workspace;
}
