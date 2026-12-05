import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';

test('changeover links share only a revocable, expiring checklist snapshot', async () => {
  const records = [];
  let linked;
  const columns = Object.fromEntries(['ownerKey', 'propertyId', 'tokenHash', 'propertyName', 'tasks', 'expiresAt'].map(key => [key, key]));
  const db = {
    insert: () => ({values: value => ({onConflictDoUpdate: async ({target, set}) => {
      const existing = records.find(record => target.every(key => record[key] === value[key]));
      if (existing) Object.assign(existing, set);
      else records.push(value);
    }})}),
    select: projection => ({from: () => ({where: filter => ({limit: async limit => records.filter(filter).slice(0, limit)
      .map(record => Object.fromEntries(Object.entries(projection).map(([key, column]) => [key, record[column]])))})})}),
    delete: () => ({where: async filter => {
      for (const record of records.filter(filter)) records.splice(records.indexOf(record), 1);
    }}),
  };
  const modules = {
    'node:crypto': {createHash, randomBytes},
    'drizzle-orm': {and: (...filters) => record => filters.every(filter => filter(record)), eq: (field, value) => record => record[field] === value, gt: (field, value) => record => record[field] > value},
    '../../db/index.js': {db}, '../../db/schema.js': {changeoverLinks: columns},
    '../lib/workspace-owner.mjs': {workspaceOwner: async req => req.headers.get('x-staycomply-key'), linkedWorkspace: async () => linked},
  };
  const context = vm.createContext({Request, Response, URL, TextDecoder});
  const source = await readFile(new URL('../netlify/functions/changeover.mts', import.meta.url), 'utf8');
  const module = new vm.SourceTextModule(stripTypeScriptTypes(source), {context});
  await module.link(name => new vm.SyntheticModule(Object.keys(modules[name]), function () {
    for (const [key, value] of Object.entries(modules[name])) this.setExport(key, value);
  }, {context}));
  await module.evaluate();
  const handler = module.namespace.default;
  const owner = 'workspace-example-1';
  const other = 'workspace-example-2';
  const call = (path, method, body, key) => handler(new Request(`https://example.test/api/${path}`, {
    method, headers: {...(body ? {'Content-Type': 'application/json'} : {}), ...(key ? {'x-staycomply-key': key} : {})},
    ...(body ? {body: JSON.stringify(body)} : {}),
  }));
  const links = 'changeover-links?propertyId=property-1';
  const snapshot = {propertyName: 'Example cottage', tasks: ['Replace the linen'], hours: 72};
  const lookup = token => call('changeover-checklist', 'POST', {token});
  assert.equal((await call(links, 'POST', snapshot)).status, 401);
  assert.equal((await call(links, 'POST', {...snapshot, tasks: []}, owner)).status, 422);
  assert.equal((await call(links, 'POST', {...snapshot, hours: 1000}, owner)).status, 422);
  assert.equal((await call(links, 'POST', {...snapshot, tasks: ['t'.repeat(21_000)]}, owner)).status, 422);
  assert.equal(records.length, 0);

  const created = await call(links, 'POST', snapshot, owner);
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('cache-control'), 'no-store');
  const {token, expiresAt} = await created.json();
  assert.equal(token.length, 64);
  assert.ok(records[0].tokenHash === createHash('sha256').update(token).digest('hex'));
  assert.equal((await call(links, 'GET', null, owner)).status, 200);
  assert.deepEqual(await (await call(links, 'GET', null, other)).json(), {expiresAt: null});
  assert.equal((await call(links, 'DELETE', null, other)).status, 204);
  assert.equal((await call('changeover-links?propertyId=property-2', 'DELETE', null, owner)).status, 204);
  const shared = await lookup(token);
  assert.equal(shared.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await shared.json(), {propertyName: snapshot.propertyName, tasks: snapshot.tasks, expiresAt});
  linked = {properties: [{id: 'property-1'}]};
  assert.equal((await lookup(token)).status, 200);
  linked.properties = [];
  assert.equal((await lookup(token)).status, 404);
  linked = undefined;

  const second = await (await call(links, 'POST', {...snapshot, tasks: ['Check welcome supplies']}, owner)).json();
  assert.equal(records.length, 1);
  assert.equal((await lookup(token)).status, 404);
  assert.equal((await lookup(second.token)).status, 200);
  records[0].expiresAt = new Date(0);
  assert.equal((await lookup(second.token)).status, 404);
  assert.deepEqual(await (await call(links, 'GET', null, owner)).json(), {expiresAt: null});

  const third = await (await call(links, 'POST', snapshot, owner)).json();
  assert.equal((await call(links, 'DELETE', null, owner)).status, 204);
  assert.equal((await lookup(third.token)).status, 404);
});
