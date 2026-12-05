import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import * as workspaceRecords from '../workspace-records.mjs';

async function setup() {
  let user;
  const rows = [];
  const syncedWorkspaces = Object.fromEntries(['userId', 'ownerKey', 'revision', 'properties'].map(key => [key, key]));
  const db = {
    select: projection => ({ from: () => ({ where: matches => ({ limit: async count => rows.filter(matches).slice(0, count).map(row => projection ? Object.fromEntries(Object.entries(projection).map(([key, field]) => [key, row[field]])) : row) }) }) }),
    insert: () => ({ values: values => ({ onConflictDoNothing: () => ({ returning: async () => {
      if (rows.some(row => row.ownerKey === values.ownerKey || row.userId === values.userId)) return [];
      rows.push(values);
      return [values];
    } }) }) }),
    update: () => ({ set: values => ({ where: matches => ({ returning: async () => {
      const row = rows.find(matches);
      return row ? [Object.assign(row, values)] : [];
    } }) }) }),
  };
  const dependencies = {
    '@netlify/identity': {getUser: async () => user, verifyRequestOrigin: req => {
      if (req.headers.get('origin') !== new URL(req.url).origin) throw new Error('Invalid origin');
    }},
    'drizzle-orm': {eq: (field, value) => row => row[field] === value, and: (...filters) => row => filters.every(filter => filter(row))},
    '../../db/index.js': {db}, '../../db/schema.js': {syncedWorkspaces}, '../../workspace-records.mjs': workspaceRecords,
  };
  const context = vm.createContext({ Request, Response, crypto, TextEncoder });
  const source = async path => new vm.SourceTextModule(stripTypeScriptTypes(await readFile(new URL(path, import.meta.url), 'utf8')), {context});
  const owner = await source('../netlify/lib/workspace-owner.mts');
  const route = await source('../netlify/functions/workspace-sync.mts');
  await route.link(spec => {
    if (spec === '../lib/workspace-owner.mjs') return owner;
    return new vm.SyntheticModule(Object.keys(dependencies[spec]), function () {
      for (const [key, value] of Object.entries(dependencies[spec])) this.setExport(key, value);
    }, {context});
  });
  await route.evaluate();
  return {handler: route.namespace.default, owner: owner.namespace.workspaceOwner, signIn: id => { user = id ? {id} : null; }};
}

const device = 'device-workspace-fixture';
const property = {
  id:'cottage', name:'Harbour Cottage', address:'Quay Road', region:'england',
  checklist:{gas:true}, gas:{certNo:'CP12-example'}, electrical:{}, unvented:{}, fire:{}, insurance:{}, legionella:{}, radon:{}, epc:{}, utilities:{},
};

test('property backups round trip and restore only missing IDs', () => {
  const {propertyBackup, readPropertyBackup, mergePropertyBackup} = workspaceRecords;
  const extra = {...property, id:'another-cottage'};
  const backup = readPropertyBackup(propertyBackup([property, extra]));
  assert.deepEqual(backup, [property, extra]);
  const current = {...property, name:'Current name', gas:{certNo:'Current certificate'}};
  assert.deepEqual(mergePropertyBackup([current], backup), {properties:[current, extra], added:1, skipped:1});
  assert.throws(() => readPropertyBackup(propertyBackup([property, {...property}])), /valid AegisLet/);
  assert.throws(() => readPropertyBackup(propertyBackup([{...property, gas:{expiry:[]}}])), /valid AegisLet/);
  assert.throws(() => readPropertyBackup(propertyBackup([{...property, ownerKey:'unexpected'}])), /valid AegisLet/);
  assert.throws(() => readPropertyBackup('{'), /valid AegisLet/);
  assert.throws(() => readPropertyBackup('£'.repeat(500_001)), /size limit/);
  const large = Array.from({length:500}, (_, index) => ({...property, id:`cottage-${index}`}));
  assert.throws(() => mergePropertyBackup(large, [extra]), /size limit/);
});
const request = (method, {account, key, body, origin = 'https://example.test'} = {}) => new Request('https://example.test/api/workspace-sync', {
  method,
  headers: {origin, ...(account ? {'x-aegislet-account':account} : {}), ...(key ? {'x-staycomply-key':key} : {})},
  body: body ? JSON.stringify(body) : undefined,
});

test('linking protects existing workspace records and serves the same data on another device', async () => {
  const {handler, owner, signIn} = await setup();
  assert.equal(await owner(request('GET', {key:device})), device);
  assert.equal((await handler(request('GET'))).status, 401);
  signIn('account-one');
  const claim = {account:'account-one', key:device, body:{properties:[property], userId:'account-two'}};
  assert.equal((await handler(request('POST', {...claim, origin:'https://other.test'}))).status, 403);
  assert.equal((await handler(request('POST', {...claim, account:'account-two'}))).status, 401);
  const linked = await handler(request('POST', claim));
  assert.equal(linked.status, 201);
  const result = await linked.json();
  assert.equal(result.account, 'account-one');
  assert.equal(result.workspace.ownerKey, undefined);
  assert.equal(await owner(request('GET', {key:device})), null);
  assert.equal(await owner(request('GET', {account:'account-one'})), device);
  assert.equal(await owner(request('DELETE', {account:'account-one', origin:'https://other.test'})), null);
  assert.equal((await handler(request('POST', claim))).status, 200);
  assert.deepEqual(await (await handler(request('GET'))).json(), result);
  signIn('account-two');
  assert.equal((await (await handler(request('GET'))).json()).workspace, null);
  assert.equal(await owner(request('GET', {account:'account-one', key:device})), null);
  assert.equal((await handler(request('POST', {...claim, account:'account-two'}))).status, 409);
});

test('a stale device cannot overwrite new changes and a save is safe to retry', async () => {
  const {handler, signIn} = await setup();
  signIn('account-one');
  const account = 'account-one';
  const created = await (await handler(request('POST', {account, key:device, body:{properties:[property]}}))).json();
  const body = {revision:created.workspace.revision, nextRevision:crypto.randomUUID(), properties:[{...property, name:'Updated cottage'}]};
  const call = values => handler(request('PUT', {account, body:values}));
  assert.equal((await call({...body, properties:[property, property]})).status, 422);
  const saved = await call(body);
  assert.equal(saved.status, 200);
  assert.equal(saved.headers.get('cache-control'), 'private, no-store');
  assert.equal((await call(body)).status, 200);
  assert.equal((await call({...body, nextRevision:crypto.randomUUID(), properties:[]})).status, 409);
  const latest = await (await handler(request('GET'))).json();
  assert.equal(latest.workspace.properties[0].name, 'Updated cottage');
});
