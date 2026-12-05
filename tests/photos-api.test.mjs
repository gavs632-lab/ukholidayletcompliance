import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';

test('certificate attachments validate dates and retain property, section and workspace scope', async () => {
  let inserted, condition;
  const columns = Object.fromEntries(['id','ownerKey','propertyId','section','kind','caption','expiryDate','contractorNotes','createdAt'].map(key => [key,key]));
  const db = {
    insert: () => ({values: value => { inserted = value; return {returning:async()=>[value]};}}),
    select: () => ({from:()=>({where:value=>{condition=value;return {orderBy:async()=>[]};}})}),
  };
  const modules = {
    '@netlify/blobs': {getStore:()=>({set:async()=>{},delete:async()=>{}})},
    'drizzle-orm': {and:(...v)=>v,eq:(...v)=>v,desc:v=>v},
    '../../db/index.js': {db}, '../../db/schema.js': {propertyPhotos:columns},
    '../lib/workspace-owner.mjs': {workspaceOwner:async req=>req.headers.get('x-staycomply-key')},
  };
  const context=vm.createContext({Response,Request,URL,crypto});
  const source=await fs.readFile(new URL('../netlify/functions/photos.mts',import.meta.url),'utf8');
  const mod=new vm.SourceTextModule(stripTypeScriptTypes(source),{context});
  await mod.link(name=>new vm.SyntheticModule(Object.keys(modules[name]),function(){for(const [key,value] of Object.entries(modules[name]))this.setExport(key,value);},{context}));
  await mod.evaluate();
  const handler=mod.namespace.default;
  const request=(method,extra='')=>new Request('https://example.test/api/photos?propertyId=house-1&section=gas&kind=certificate'+extra,{method,headers:{'x-staycomply-key':'workspace-123456789','Content-Type':'image/jpeg'},...(method==='POST'?{body:new Uint8Array([255,216,255,0])}:{})});
  assert.equal((await handler(request('POST','&expiryDate=2027-02-30'))).status,422);
  assert.equal(inserted,undefined);
  assert.equal((await handler(request('POST','&expiryDate=2027-03-01&contractorNotes=Boiler%20service'))).status,201);
  assert.equal(inserted.kind,'certificate');
  assert.equal(inserted.expiryDate,'2027-03-01');
  assert.equal(inserted.contractorNotes,'Boiler service');
  assert.equal(inserted.propertyId,'house-1');
  assert.equal(inserted.section,'gas');
  await handler(request('GET'));
  const serialized=JSON.stringify(condition);
  for(const value of ['workspace-123456789','house-1','gas','certificate']) assert.ok(serialized.includes(value));
});
