import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import * as rules from '../compliance-rules.mjs';

async function handler(file,modules){
  const source=await fs.readFile(new URL('../netlify/functions/'+file,import.meta.url),'utf8');
  const code=stripTypeScriptTypes(source);
  const context=vm.createContext({Response,Request,URL,crypto});
  const mod=new vm.SourceTextModule(code,{context});
  await mod.link(spec=>{
    const values=modules[spec];if(!values)throw new Error('Unexpected dependency: '+spec);
    return new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v] of Object.entries(values))this.setExport(k,v);},{context});
  });
  await mod.evaluate();return mod.namespace.default;
}
const request=(method,body,query='')=>new Request('https://checker.example/api/compliance-reports'+query,{method,headers:{Origin:'https://checker.example','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
const origin=req=>{if(req.headers.get('Origin')!==new URL(req.url).origin)throw new Error('Invalid origin');};

test('reports require authentication, scope reads and deletes, and ignore supplied ownership',async()=>{
  let user=null,calls=[];
  const columns={id:'id',userId:'user_id',report:'report',createdAt:'created_at'};
  const db={
    select:()=>({from:()=>({where:condition=>{calls.push(['select',condition]);return {orderBy:()=>({limit:async n=>{assert.equal(n,50);return [];}})};}})}),
    insert:()=>({values:values=>{calls.push(['insert',values]);return {returning:async()=>[{id:values.id}]};}}),
    delete:()=>({where:async condition=>calls.push(['delete',condition])})
  };
  const fn=await handler('compliance-reports.mts',{
    '@netlify/identity':{getUser:async()=>user,verifyRequestOrigin:origin},
    'drizzle-orm':{eq:(a,b)=>[a,b],and:(...v)=>v,desc:v=>v},
    '../../db/index.js':{db},'../../db/schema.js':{complianceReports:columns},'../../compliance-rules.mjs':rules
  });
  assert.equal((await fn(request('GET'))).status,401);assert.equal(calls.length,0);
  user={id:'owner-a'};assert.equal((await fn(request('GET'))).status,200);assert.deepEqual(calls.pop(),['select',['user_id','owner-a']]);
  const profile={nation:'scotland',type:'entire',gas:'no',solidFuel:'no'};
  const answers=Object.fromEntries(rules.requirements(profile).map(i=>[i.id,'no']));
  assert.equal((await fn(request('POST',{profile,answers,userId:'owner-b',report:{items:[]},details:{propertyName:'Harbour View',features:{oil:true},dates:{fire:'2027-04-15'}}}))).status,201);
  const insert=calls.pop()[1];assert.equal(insert.userId,'owner-a');assert(insert.report.items.length>0);assert.equal(insert.report.profile.nation,'scotland');
  assert.equal(insert.report.review.propertyName,'Harbour View');assert.equal(insert.report.review.features[0].key,'oil');assert.equal(insert.report.review.renewals[0].dueDate,'2027-04-15');
  assert.equal((await fn(request('POST',{profile,answers:{}}))).status,422);
  assert.equal((await fn(request('POST',{profile,answers,details:{dates:{fire:'2027-04-31'}}}))).status,422);
  assert.equal((await fn(request('DELETE',null,'?id=other-users-id'))).status,204);
  assert.deepEqual(calls.pop(),['delete',[['user_id','owner-a'],['id','other-users-id']]]);
  const bad=new Request('https://checker.example/api/compliance-reports',{method:'POST',headers:{Origin:'https://other.example'},body:'{}'});
  assert.equal((await fn(bad)).status,403);assert.equal(calls.length,0);
});
test('account flow handles confirmation without falsely claiming a session',async()=>{
  const calls=[];class AuthError extends Error{}
  const stub=name=>async(...args)=>{calls.push(name);return name==='signup'?{confirmedAt:undefined}:{email:'fixture@example.test'};};
  const identity={getUser:async()=>null,login:stub('login'),signup:stub('signup'),logout:stub('logout'),confirmEmail:stub('confirm'),recoverPassword:stub('reset'),requestPasswordRecovery:stub('recovery'),refreshSession:stub('refresh'),verifyRequestOrigin:origin,AuthError};
  const fn=await handler('checker-auth.mts',{'@netlify/identity':identity});
  const signup=await fn(request('POST',{action:'signup',email:'fixture@example.test',password:'fixture-password'}));assert.equal(signup.status,200);assert.equal((await signup.json()).authenticated,false);
  const confirm=await fn(request('POST',{action:'confirm',token:'fixture-confirmation'}));assert.equal((await confirm.json()).authenticated,false);
  const reset=await fn(request('POST',{action:'reset',token:'fixture-recovery',password:'fixture-password'}));assert.equal((await reset.json()).authenticated,true);assert.deepEqual(calls.slice(-2),['reset','login']);
  assert.equal((await fn(request('POST',{action:'signup',email:'invalid',password:'short'}))).status,422);
  assert.equal((await fn(request('POST',{action:'not-an-action'}))).status,400);
});
