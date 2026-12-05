import { getUser, verifyRequestOrigin } from '@netlify/identity';
import { and, desc, eq } from 'drizzle-orm';
import type { Config } from '@netlify/functions';
import { db } from '../../db/index.js';
import { complianceReports } from '../../db/schema.js';
import { makeReport } from '../../compliance-rules.mjs';

export default async (req: Request) => {
  const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
  try {
    if(!['GET','POST','DELETE'].includes(req.method))return json({error:'Method not allowed'},405);
    if(req.method!=='GET') {
      try { verifyRequestOrigin(req); } catch { return json({error:'Request origin is not allowed.'},403); }
    }
    const user=await getUser();
    if(!user)return json({error:'Sign in to access your reports.'},401);
    if(req.method==='GET') {
      const records=await db.select({id:complianceReports.id,report:complianceReports.report,createdAt:complianceReports.createdAt}).from(complianceReports).where(eq(complianceReports.userId as any,user.id) as any).orderBy(desc(complianceReports.createdAt as any) as any).limit(50);
      return json(records);
    }
    if(req.method==='DELETE') {
      const id=new URL(req.url).searchParams.get('id');
      if(!id||id.length>80)return json({error:'Invalid report'},422);
      await db.delete(complianceReports).where(and(eq(complianceReports.userId as any,user.id),eq(complianceReports.id as any,id)) as any);
      return new Response(null,{status:204,headers:{'Cache-Control':'no-store'}});
    }
    const raw=await req.text();
    if(raw.length>8192)return json({error:'Request too large'},413);
    let report;
    try {const body=JSON.parse(raw);report=makeReport(body.profile,body.answers,body.details);}catch{return json({error:'Check your property details, evidence answers and renewal dates.'},422);}
    const [record]=await db.insert(complianceReports).values({id:crypto.randomUUID(),userId:user.id,report}).returning({id:complianceReports.id,createdAt:complianceReports.createdAt});
    return json(record,201);
  } catch {return json({error:'Reports are unavailable. Your current result is still visible; please try again.'},503);}
};
export const config: Config={path:'/api/compliance-reports',rateLimit:{windowSize:60,windowLimit:40,aggregateBy:['ip','domain']}};
